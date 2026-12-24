"""Voz natural do Jarvis, local. Recebe uma linha JSON por fala e grava um WAV.

Entrada: {"id": 1, "texto": "...", "voz": "M1", "saida": "C:/.../x.wav"}
Saida:   {"id": 1, "ok": true}
"""
import json
import os
import sys
import wave

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")  # o baixador novo quebra em alguns processadores
sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")
real_stdout = sys.stdout
sys.stdout = sys.stderr  # avisos da biblioteca nao se misturam com as respostas


def reply(data):
    real_stdout.write(json.dumps(data) + "\n")
    real_stdout.flush()


def main():
    import numpy as np
    from supertonic import TTS

    # So baixa o modelo na instalacao; no uso normal nao precisa de internet
    engine = TTS(model="supertonic-3", auto_download="--baixar" in sys.argv)
    styles = {}
    reply({"pronto": True})
    if "--baixar" in sys.argv:
        return
    for line in sys.stdin:
        order = {}
        try:
            order = json.loads(line)
            voice = order.get("voz", "M1")
            if voice not in styles:
                styles[voice] = engine.get_voice_style(voice)
            sound, _ = engine.synthesize(order["texto"], voice_style=styles[voice], lang="pt", total_steps=6, speed=1.08)
            pcm = (np.clip(sound.squeeze(), -1, 1) * 32767).astype("<i2").tobytes()
            with wave.open(order["saida"], "wb") as out:
                out.setnchannels(1)
                out.setsampwidth(2)
                out.setframerate(engine.sample_rate)
                out.writeframes(pcm)
            reply({"id": order["id"], "ok": True})
        except Exception as error:  # uma fala com problema nao derruba as proximas
            reply({"id": order.get("id"), "ok": False, "erro": type(error).__name__})


main()
