package com.jarvis.celular

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.app.KeyguardManager
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.net.Uri
import android.provider.Settings
import java.text.Normalizer

/** O que o computador pode pedir a este celular: uma lista fechada. De pessoal, só as notificações, se a pessoa permitir. */
class Aparelho(private val tela: Context) {
    private val fila = Handler(Looper.getMainLooper())
    private var toque: Ringtone? = null

    fun fazer(acao: String, alvo: String, naFrente: Boolean): String = try {
        when (acao) {
            "abrir" -> abrir(alvo, naFrente || Settings.canDrawOverlays(tela)) // sem essa permissão o Android ignora, sem avisar, quem abre algo do fundo
            "tocar" -> tocar()
            "parar" -> { parar(); "O celular parou de tocar." }
            "bateria" -> bateria()
            "volume" -> volume(alvo)
            "lanterna" -> lanterna(alvo != "desligar")
            "mensagem" -> mensagem(alvo, naFrente || Settings.canDrawOverlays(tela))
            "notificacoes" -> if (alvo.contains("texto")) Notificacoes.lista(tela, alvo.startsWith("whatsapp")) else Notificacoes.resumo(tela, alvo == "whatsapp")
            "tempo-tela" -> tempoDeTela(alvo, naFrente || Settings.canDrawOverlays(tela))
            "acender" -> acender()
            "ajustes" -> ajustes(alvo, naFrente || Settings.canDrawOverlays(tela))
            else -> "O celular não sabe fazer isso."
        }
    } catch (e: Exception) {
        "O celular não conseguiu fazer isso."
    }

    /** Uma tela de configuração do Android, de uma lista fechada. */
    private fun ajustes(alvo: String, direto: Boolean): String {
        val (acao, nome) = TELAS[alvo] ?: return "Não conheço essa parte das configurações."
        val pedido = Intent(acao)
        if (pedido.resolveActivity(tela.packageManager) == null) return mostrar(Intent(Settings.ACTION_SETTINGS), "as configurações, porque este celular não tem uma tela só de $nome,", direto)
        return mostrar(pedido, "as configurações de $nome", direto)
    }

    private fun simples(texto: String) = Normalizer.normalize(texto.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").replace(Regex("[^a-z0-9]+"), " ").trim()

    private fun abrir(alvo: String, direto: Boolean): String {
        val pedido = simples(alvo)
        if (pedido.isEmpty()) return "Qual aplicativo?"
        if (Regex("^(configurac(ao|oes)|ajustes)$").matches(pedido)) {
            return mostrar(Intent(Settings.ACTION_SETTINGS), "as configurações", direto)
        }
        val pacotes = tela.packageManager
        val iniciais = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pacotes.queryIntentActivities(iniciais, 0).map { it.loadLabel(pacotes).toString() to it.activityInfo.packageName }
        val junto = pedido.replace(" ", "")
        val achado = apps.firstOrNull { simples(it.first).replace(" ", "") == junto }
            ?: apps.filter { " ${simples(it.first)} ".contains(" $pedido ") || (junto.length >= 4 && simples(it.first).replace(" ", "").contains(junto)) }.minByOrNull { it.first.length }
            ?: return "Não achei $alvo no celular."
        val abrir = pacotes.getLaunchIntentForPackage(achado.second) ?: return "O celular não deixou abrir ${achado.first}."
        return mostrar(abrir, achado.first, direto)
    }

    /** Com o Jarvis fechado e sem a permissão, o máximo que o Android deixa é um aviso para tocar. */
    private fun mostrar(pedido: Intent, nome: String, direto: Boolean): String {
        pedido.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (direto) {
            tela.startActivity(pedido)
            return "Abri $nome no celular."
        }
        if (!Avisos.ligado(tela)) return "@fundo"
        val toque = PendingIntent.getActivity(tela, 7, pedido, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val aviso = Notification.Builder(tela, Avisos.RECADOS).setSmallIcon(R.drawable.icone_aviso).setContentTitle("Abrir $nome").setContentText("Pedido no computador. Toque para abrir.").setContentIntent(toque).setAutoCancel(true).build()
        (tela.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(7, aviso)
        return "Deixei um aviso no celular: toque nele para abrir $nome. Para eu abrir direto, permita em Ajustes, no aplicativo do Jarvis."
    }

    /** Só deixa o texto pronto no WhatsApp: escolher a pessoa e enviar é com quem está com o celular. */
    private fun mensagem(texto: String, direto: Boolean): String {
        if (texto.isBlank()) return "Qual mensagem?"
        val pedido = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, texto.take(500)).setPackage("com.whatsapp")
        if (pedido.resolveActivity(tela.packageManager) == null) return "Não achei o WhatsApp no celular."
        return mostrar(pedido, "o WhatsApp com a mensagem pronta", direto)
    }

    /** Quanto a tela espera sem uso antes de apagar. Mudar exige uma permissão que só a pessoa liga. */
    private fun tempoDeTela(alvo: String, direto: Boolean): String {
        val atual = Settings.System.getInt(tela.contentResolver, Settings.System.SCREEN_OFF_TIMEOUT, 30000) / 1000
        if (alvo == "ver") return "A tela do celular apaga depois de ${tempo(atual)} sem uso."
        if (!Settings.System.canWrite(tela)) {
            if (direto) tela.startActivity(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${tela.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return if (direto) "Abri a permissão no celular: ligue Permitir modificar configurações e me peça de novo. É uma vez só." else "Falta uma permissão: no aplicativo do Jarvis, toque em Ajustes e em Mudar o tempo de tela."
        }
        val novo = when (alvo) {
            "mais" -> TEMPOS.firstOrNull { it > atual } ?: TEMPOS.last()
            "menos" -> TEMPOS.lastOrNull { it < atual } ?: TEMPOS.first()
            else -> alvo.toIntOrNull()?.coerceIn(TEMPOS.first(), TEMPOS.last()) ?: return "Por quanto tempo a tela fica ligada?"
        }
        Settings.System.putInt(tela.contentResolver, Settings.System.SCREEN_OFF_TIMEOUT, novo * 1000)
        return "Pronto. A tela do celular agora apaga depois de ${tempo(novo)} sem uso."
    }

    private fun tempo(s: Int) = if (s < 60) "$s segundos" else if (s < 120) "um minuto" else "${s / 60} minutos"

    /** Acende a tela. Tirar o bloqueio é só com a digital ou a senha da pessoa. */
    private fun acender(): String {
        val energia = tela.getSystemService(Context.POWER_SERVICE) as PowerManager
        @Suppress("DEPRECATION")
        energia.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "jarvis:acender").acquire(10000)
        val trancado = (tela.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceLocked
        return if (trancado) "Acendi a tela do celular. Ele está bloqueado, e desbloquear é só com a sua digital ou senha: o Android não deixa nenhum aplicativo fazer isso." else "A tela do celular está acesa e desbloqueada."
    }

    private companion object {
        val TEMPOS = listOf(15, 30, 60, 120, 300, 600, 1800)
        val TELAS = mapOf(
            "tela" to (Settings.ACTION_DISPLAY_SETTINGS to "tela"),
            "som" to (Settings.ACTION_SOUND_SETTINGS to "som"),
            "wifi" to (Settings.ACTION_WIFI_SETTINGS to "Wi-Fi"),
            "bluetooth" to (Settings.ACTION_BLUETOOTH_SETTINGS to "Bluetooth"),
            "bateria" to (Intent.ACTION_POWER_USAGE_SUMMARY to "bateria"),
            "aplicativos" to (Settings.ACTION_APPLICATION_SETTINGS to "aplicativos"),
            "notificacoes" to ("android.settings.NOTIFICATION_SETTINGS" to "notificações"),
            "armazenamento" to (Settings.ACTION_INTERNAL_STORAGE_SETTINGS to "armazenamento"),
            "localizacao" to (Settings.ACTION_LOCATION_SOURCE_SETTINGS to "localização"),
            "seguranca" to (Settings.ACTION_SECURITY_SETTINGS to "segurança"),
            "acessibilidade" to (Settings.ACTION_ACCESSIBILITY_SETTINGS to "acessibilidade"),
            "data" to (Settings.ACTION_DATE_SETTINGS to "data e hora"),
            "idioma" to (Settings.ACTION_LOCALE_SETTINGS to "idioma"),
            "sobre" to (Settings.ACTION_DEVICE_INFO_SETTINGS to "sobre o telefone"),
        )
    }

    /** Pelo canal do alarme: toca mesmo no silencioso. */
    private fun tocar(): String {
        parar()
        val som = RingtoneManager.getRingtone(tela, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)) ?: return "O celular está sem toque configurado."
        som.audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
        som.play()
        toque = som
        fila.postDelayed({ if (toque === som) parar() }, 20000)
        return "O celular está tocando por vinte segundos."
    }

    fun parar() {
        toque?.stop()
        toque = null
    }

    private fun bateria(): String {
        val dados = tela.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return "A bateria do celular está em ${dados.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)} por cento${if (dados.isCharging) ", carregando" else ""}."
    }

    private fun volume(alvo: String): String {
        val som = tela.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val canal = AudioManager.STREAM_MUSIC
        val maximo = som.getStreamMaxVolume(canal)
        val atual = som.getStreamVolume(canal)
        val passo = maxOf(1, maximo / 5)
        val novo = when (alvo) {
            "mais" -> atual + passo
            "menos" -> atual - passo
            else -> (alvo.toIntOrNull() ?: return "Qual volume, de 0 a 100?") * maximo / 100
        }.coerceIn(0, maximo)
        som.setStreamVolume(canal, novo, 0)
        return "Volume do celular em ${novo * 100 / maximo} por cento."
    }

    private fun lanterna(ligar: Boolean): String {
        val cameras = tela.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val comLuz = cameras.cameraIdList.firstOrNull { cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } ?: return "Este celular não tem lanterna."
        cameras.setTorchMode(comLuz, ligar)
        return if (ligar) "Liguei a lanterna do celular." else "Desliguei a lanterna do celular."
    }
}
