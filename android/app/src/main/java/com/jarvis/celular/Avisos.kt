package com.jarvis.celular

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Lembretes e e-mails importantes com o aplicativo fechado. O celular fica
 * ligado ao próprio computador, sem servidor de terceiros no meio, e só recebe.
 */
class Avisos : Service() {
    @Volatile private var vivo = false
    @Volatile private var linha: HttpURLConnection? = null
    private val espera = Object()
    private var redeMudou = false

    /** Voltou a rede: tenta na hora, em vez de esperar o intervalo inteiro. */
    private val rede = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(nova: Network) = synchronized(espera) { redeMudou = true; espera.notifyAll() }
    }
    private val aparelho by lazy { Aparelho(this) }
    private val guardado by lazy { getSharedPreferences("conexao", MODE_PRIVATE) }

    override fun onBind(pedido: Intent?): IBinder? = null

    override fun onStartCommand(pedido: Intent?, opcoes: Int, id: Int): Int {
        val fixa = Notification.Builder(this, LIGACAO).setSmallIcon(R.drawable.icone_aviso).setContentTitle("Avisos do Jarvis ligados")
            .setContentText("Esperando lembretes e e-mails importantes do computador.").setContentIntent(abrirApp()).setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(FIXA, fixa, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(FIXA, fixa)
        if (!vivo) {
            vivo = true
            getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(rede)
            thread(name = "avisos") { escutar() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        if (vivo) getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(rede)
        vivo = false
        synchronized(espera) { espera.notifyAll() }
        linha?.disconnect()
        super.onDestroy()
    }

    private fun abrirApp(): PendingIntent =
        PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    private fun escutar() {
        val conexao = Conexao(this)
        var intervalo = MINIMO
        while (vivo) {
            val origem = conexao.procurar()
            val chave = origem?.let { conexao.levarChave(); conexao.chave(it) }
            if (origem != null && chave != null && receber(origem, chave)) intervalo = MINIMO
            val mudou = synchronized(espera) {
                if (vivo && !redeMudou) espera.wait(intervalo)
                redeMudou.also { redeMudou = false }
            }
            if (mudou) Thread.sleep(2000) // a rede acabou de subir: o Tailscale precisa de um instante
            intervalo = if (mudou) MINIMO else minOf(intervalo * 2, MAXIMO) // computador desligado: tenta cada vez menos, para poupar bateria
        }
    }

    /** @return true se chegou a ficar ligado */
    private fun receber(origem: String, chave: String): Boolean {
        var ligou = false
        try {
            val pedido = URL("$origem/api/avisos?desde=${guardado.getLong("ultimoAviso", 0)}").openConnection() as HttpURLConnection
            linha = pedido
            pedido.setRequestProperty("Cookie", chave)
            pedido.connectTimeout = 10000
            pedido.readTimeout = 150000 // o computador dá sinal de vida a cada minuto
            if (pedido.responseCode != 200) return false
            ligou = true
            pedido.inputStream.bufferedReader().use { entrada ->
                var tipo = ""
                while (vivo) {
                    val texto = entrada.readLine() ?: break
                    when {
                        texto.startsWith("event: ") -> tipo = texto.removePrefix("event: ")
                        texto.isEmpty() -> tipo = ""
                        !texto.startsWith("data: ") -> {}
                        tipo == "celular" -> atender(origem, chave, JSONObject(texto.removePrefix("data: ")))
                        else -> mostrar(JSONObject(texto.removePrefix("data: ")))
                    }
                }
            }
        } catch (e: Exception) {
            // computador desligou ou a rede caiu: tenta de novo mais tarde
        } finally {
            linha?.disconnect()
            linha = null
        }
        return ligou
    }

    /** Pedido feito no computador com o aplicativo fechado: a mesma lista fechada de ações. */
    private fun atender(origem: String, chave: String, pedido: JSONObject) {
        val texto = aparelho.fazer(pedido.optString("acao"), pedido.optString("alvo"), false)
        thread {
            try {
                val resposta = URL("$origem/api/celular-resposta").openConnection() as HttpURLConnection
                resposta.requestMethod = "POST"
                resposta.doOutput = true
                resposta.connectTimeout = 5000
                resposta.readTimeout = 5000
                resposta.setRequestProperty("Cookie", chave)
                resposta.setRequestProperty("Origin", origem)
                resposta.setRequestProperty("Content-Type", "application/json")
                resposta.outputStream.use { it.write(JSONObject().put("id", pedido.optInt("id")).put("texto", texto).toString().toByteArray()) }
                resposta.responseCode
                resposta.disconnect()
            } catch (e: Exception) {
                // o computador avisa que não teve resposta
            }
        }
    }

    private fun mostrar(aviso: JSONObject) {
        val numero = aviso.optLong("id")
        val titulo = aviso.optString("titulo").take(100)
        val texto = aviso.optString("texto").take(300)
        guardado.edit().putLong("ultimoAviso", numero).apply()
        // Na tela bloqueada aparece só que há um aviso, sem o conteúdo
        val publico = Notification.Builder(this, RECADOS).setSmallIcon(R.drawable.icone_aviso).setContentTitle("Aviso do Jarvis").build()
        val recado = Notification.Builder(this, RECADOS).setSmallIcon(R.drawable.icone_aviso).setContentTitle(titulo).setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto)).setContentIntent(abrirApp()).setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publico).build()
        (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify((numero % 100000).toInt() + 10, recado)
    }

    companion object {
        private const val LIGACAO = "ligacao"
        const val RECADOS = "recados"
        private const val FIXA = 1
        private const val MINIMO = 10000L
        private const val MAXIMO = 120000L

        fun ligado(contexto: Context) = contexto.getSharedPreferences("conexao", Context.MODE_PRIVATE).getBoolean("avisos", false)

        fun ligar(contexto: Context) {
            contexto.getSharedPreferences("conexao", Context.MODE_PRIVATE).edit().putBoolean("avisos", true).apply()
            iniciar(contexto)
        }

        fun desligar(contexto: Context) {
            contexto.getSharedPreferences("conexao", Context.MODE_PRIVATE).edit().putBoolean("avisos", false).apply()
            contexto.stopService(Intent(contexto, Avisos::class.java))
        }

        fun iniciar(contexto: Context) {
            val canais = contexto.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            canais.createNotificationChannel(NotificationChannel(LIGACAO, "Ligação com o computador", NotificationManager.IMPORTANCE_MIN))
            canais.createNotificationChannel(NotificationChannel(RECADOS, "Lembretes e e-mails importantes", NotificationManager.IMPORTANCE_HIGH))
            contexto.startForegroundService(Intent(contexto, Avisos::class.java))
        }
    }
}

/** Celular reiniciado: volta a escutar, se a pessoa tinha ligado. */
class AoLigar : BroadcastReceiver() {
    override fun onReceive(contexto: Context, pedido: Intent) {
        if (pedido.action == Intent.ACTION_BOOT_COMPLETED && Avisos.ligado(contexto)) Avisos.iniciar(contexto)
    }
}
