#!/usr/bin/env python3
"""
Vosk Stream - escuta PCM 16kHz mono 16-bit via stdin e detecta a
wake word "jarvis" (ou, em modo CANCEL, frases de cancelamento).

Protocolo de stdin:
    LEN:<n>\n<bytes>   -> n bytes de audio PCM (16kHz mono 16-bit LE)
    CMD:mode\n         -> "mode" pode ser "wake", "cancel" ou "resume"

Protocolo de stdout:
    READY      -> pronto para receber audio
    __WAKE__   -> wake word detectada (modo wake)
    __CANCEL__ -> pedido de cancelamento detectado (modo cancel)
    __RESUME__ -> "Jarvis, volta" detectado (modo resume)
    STOPPED    -> encerrado

Erros vao para stderr. Exit code 0 em sucesso, 1 em erro.
"""

import sys
import os
import io
import json
import re
import signal
import time
import unicodedata

SAMPLE_RATE = 16000
WAKE_MARKER = "__WAKE__"
CANCEL_MARKER = "__CANCEL__"
RESUME_MARKER = "__RESUME__"
DEBUG = os.environ.get("JARVIS_VOSK_DEBUG") == "1"

# A lista oficial fica em src/voice/vosk/wakewords.js e chega por env.
# O padrao abaixo so vale para rodar este script a mao.
WAKE_VARIANTS = [
    v.strip()
    for v in os.environ.get("JARVIS_WAKE_VARIANTS", "jarvis,jarvi,javis,jarbas").split(",")
    if v.strip()
]

RESUME_PHRASES = [
    "volta",
    "voltar",
    "acorda",
    "acorde",
    "retoma",
    "retornar",
    "voltou",
]

CANCEL_WORDS = [
    "para",
    "pare",
    "chega",
    "cala",
    "quieto",
    "quieta",
    "silencio",
    "silencia",
    "desliga",
    "desligar",
    "basta",
    "cancela",
    "cancelar",
    "interrompe",
    "interromper",
]

# Palavras que podem acompanhar um cancelamento dito sem "Jarvis"
CANCEL_FILLERS = {"ai", "isso", "agora", "por", "favor", "ja", "tudo", "pode", "parar"}


def emit_error(msg):
    print(msg, file=sys.stderr, flush=True)


def normalize_text(text):
    if not text:
        return ""
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(c for c in nfkd if not unicodedata.combining(c)).lower()


def _has_any(text, variants):
    if not text:
        return False
    for v in variants:
        if re.search(r"\b" + re.escape(v) + r"\b", text):
            return True
    return False


def is_wake_match(text):
    return _has_any(normalize_text(text), WAKE_VARIANTS)


def is_resume_match(text):
    norm = normalize_text(text)
    if not _has_any(norm, WAKE_VARIANTS):
        return False
    return _has_any(norm, RESUME_PHRASES)


def is_cancel_match(text, final=False):
    """
    "Jarvis, para" cancela na hora. Sem "Jarvis", so cancela se a frase
    inteira for o comando ("para", "cancela isso"): o microfone tambem ouve a
    voz do proprio Jarvis, e "para" e' comum no meio de frases.
    """
    norm = normalize_text(text)
    if _has_any(norm, WAKE_VARIANTS):
        return _has_any(norm, CANCEL_WORDS)
    if not final:
        return False
    words = norm.split()
    if not words or len(words) > 3 or not any(w in CANCEL_WORDS for w in words):
        return False
    return all(w in CANCEL_WORDS or w in CANCEL_FILLERS for w in words)


def read_line(buffered):
    line = b""
    while True:
        c = buffered.read(1)
        if not c:
            return None
        if c == b"\n":
            return line
        line += c
        if len(line) > 256:
            return None


def main():
    if len(sys.argv) < 2:
        emit_error("Informe o caminho do modelo: vosk_stream.py <modelo>")
        sys.exit(1)

    model_path = sys.argv[1]

    try:
        from vosk import Model, KaldiRecognizer, SetLogLevel
    except ImportError:
        emit_error("Pacote 'vosk' nao instalado. Instale com: pip install vosk")
        sys.exit(1)

    SetLogLevel(-1)

    try:
        model = Model(model_path)
    except Exception as e:
        emit_error(f"Falha ao carregar modelo Vosk: {e}")
        sys.exit(1)

    rec = KaldiRecognizer(model, SAMPLE_RATE)

    try:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
    except Exception:
        pass

    # Envolve stdin em BufferedReader pra read(1) ser barato
    raw_stdin = sys.stdin.buffer
    buffered = io.BufferedReader(raw_stdin, buffer_size=65536)

    mode = "wake"
    last_emit_at = 0.0

    print("READY", flush=True)

    def maybe_emit(text, final=False):
        nonlocal last_emit_at
        if mode == "wake":
            if not is_wake_match(text):
                return
            marker = WAKE_MARKER
        elif mode == "resume":
            if not is_resume_match(text):
                return
            marker = RESUME_MARKER
        else:  # cancel
            if not is_cancel_match(text, final):
                return
            marker = CANCEL_MARKER

        now = time.time()
        if now - last_emit_at < 1.5:
            return
        last_emit_at = now
        print(marker, flush=True)

    while True:
        raw_line = read_line(buffered)
        if raw_line is None:
            break

        try:
            line = raw_line.decode("ascii", errors="ignore").strip()
        except Exception:
            continue

        if line.startswith("CMD:"):
            new_mode = line[4:].strip().lower()
            if new_mode in ("wake", "cancel", "resume") and new_mode != mode:
                mode = new_mode
                # Descarta a frase em andamento: sem isto, o "Jarvis" que
                # acabou de ativar contaria tambem no modo seguinte.
                rec.Reset()
                last_emit_at = 0.0
            continue

        if line.startswith("LEN:"):
            try:
                n = int(line[4:])
            except ValueError:
                continue
            data = b""
            remaining = n
            while remaining > 0:
                chunk = buffered.read(remaining)
                if not chunk:
                    break
                data += chunk
                remaining -= len(chunk)
            if len(data) < n:
                break
        else:
            continue

        if not data:
            continue

        try:
            if rec.AcceptWaveform(data):
                result = json.loads(rec.Result())
                text = result.get("text", "")
                if DEBUG and text:
                    emit_error(f"[vosk final:{mode}] {text}")
                maybe_emit(text, final=True)
            else:
                partial = json.loads(rec.PartialResult())
                partial_text = partial.get("partial", "")
                if DEBUG and partial_text:
                    emit_error(f"[vosk partial:{mode}] {partial_text}")
                maybe_emit(partial_text)
        except Exception as e:
            emit_error(f"Erro durante reconhecimento: {e}")
            continue

    print("STOPPED", flush=True)
    sys.exit(0)


if __name__ == "__main__":
    main()
