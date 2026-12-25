package com.jarvis.celular

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Atualiza o aplicativo com o arquivo gerado no computador da pessoa. O Android só
 * aceita por cima um arquivo com a mesma assinatura, e sempre pede confirmação.
 */
object Atualizacao {
    private const val MAXIMO = 50 * 1024 * 1024

    @Suppress("DEPRECATION")
    fun versao(contexto: Context): Int = contexto.packageManager.getPackageInfo(contexto.packageName, 0).versionCode

    fun buscar(tela: Activity, origem: String) {
        if (!tela.packageManager.canRequestPackageInstalls()) {
            avisar(tela, "Permita que o Jarvis instale a atualização e toque em Atualizar de novo.")
            tela.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${tela.packageName}")))
            return
        }
        avisar(tela, "Baixando a atualização do computador…")
        thread {
            try {
                instalar(tela.applicationContext, baixar(origem))
            } catch (e: Exception) {
                tela.runOnUiThread { avisar(tela, "Não consegui baixar a atualização. Veja se o computador está ligado.") }
            }
        }
    }

    private fun baixar(origem: String): ByteArray {
        val ligacao = URL("$origem/aplicativo").openConnection() as HttpURLConnection
        ligacao.connectTimeout = 10000
        ligacao.readTimeout = 30000
        ligacao.instanceFollowRedirects = false
        try {
            check(ligacao.responseCode == 200 && ligacao.contentLength in 1..MAXIMO)
            return ligacao.inputStream.use { it.readBytes() }
        } finally {
            ligacao.disconnect()
        }
    }

    private fun instalar(contexto: Context, arquivo: ByteArray) {
        val instalador = contexto.packageManager.packageInstaller
        val pedido = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        pedido.setAppPackageName(contexto.packageName) // outro aplicativo é recusado
        instalador.openSession(instalador.createSession(pedido)).use { sessao ->
            sessao.openWrite("jarvis", 0, arquivo.size.toLong()).use {
                it.write(arquivo)
                sessao.fsync(it)
            }
            val mutavel = if (android.os.Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val resposta = PendingIntent.getBroadcast(contexto, 0, Intent(contexto, AoInstalar::class.java), PendingIntent.FLAG_UPDATE_CURRENT or mutavel)
            sessao.commit(resposta.intentSender)
        }
    }

    fun avisar(contexto: Context, texto: String) = Toast.makeText(contexto, texto, Toast.LENGTH_LONG).show()
}

/** O Android responde aqui: ou pede a confirmação da pessoa, ou conta que não deu. */
class AoInstalar : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(contexto: Context, resposta: Intent) {
        when (resposta.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION ->
                resposta.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)?.let { contexto.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> Atualizacao.avisar(contexto, "Atualização cancelada.")
            else -> Atualizacao.avisar(contexto, "O Android não aceitou a atualização.")
        }
    }
}
