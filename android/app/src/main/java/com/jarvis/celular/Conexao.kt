package com.jarvis.celular

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.webkit.CookieManager
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** Acha o computador sozinho: pela rede do Tailscale ou pelo cabo, o que responder. */
class Conexao(private val contexto: Context) {
    private val guardado = contexto.getSharedPreferences("conexao", Context.MODE_PRIVATE)

    /** O endereço na rede: o que o painel contou, o digitado ou o que veio junto com o aplicativo. */
    var rede: String?
        get() = guardado.getString("rede", null)
            ?: guardado.getString("origem", null)?.takeIf { it != Endereco.CABO }
            ?: Endereco.daRede(contexto.getString(R.string.rede))
        set(valor) { if (valor != null) guardado.edit().putString("rede", valor).apply() }

    private fun responde(origem: String, espera: Int): Boolean = try {
        val pedido = URL("$origem/celular").openConnection() as HttpURLConnection
        pedido.connectTimeout = espera
        pedido.readTimeout = espera
        pedido.instanceFollowRedirects = false
        try {
            pedido.responseCode == 200 && pedido.inputStream.bufferedReader().use { it.readText() }.contains("Conectar ao Jarvis")
        } finally {
            pedido.disconnect()
        }
    } catch (e: Exception) {
        false
    }

    /** Pergunta aos dois ao mesmo tempo. Chame fora da tela. A rede tem preferência: ela confirma quem está do outro lado. */
    fun procurar(): String? {
        val daRede = rede?.let { endereco -> CompletableFuture.supplyAsync { responde(endereco, 9000) } }
        val doCabo = CompletableFuture.supplyAsync { responde(Endereco.CABO, 1500) }
        try {
            if (daRede?.get(2500, TimeUnit.MILLISECONDS) == true) return rede
        } catch (e: Exception) {
            // rede lenta: vê se o cabo já respondeu
        }
        if (doCabo.get()) return Endereco.CABO
        return if (daRede?.get() == true) rede else null
    }

    /** Quem pareou pelo cabo entra pela rede com a mesma chave, sem outro código. O contrário não: no cabo não há HTTPS. */
    fun levarChave() {
        val destino = rede ?: return
        val cookies = CookieManager.getInstance()
        if (chave(destino) != null) return
        val valor = chave(Endereco.CABO) ?: return
        cookies.setCookie(destino, "$valor; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict")
        cookies.flush()
    }

    /** @return "jarvis_celular=…" para mandar ao computador, ou null se este celular não foi pareado ali */
    fun chave(origem: String): String? =
        CookieManager.getInstance().getCookie(origem)?.split(";")?.map { it.trim() }?.firstOrNull { it.startsWith("jarvis_celular=") }

    /** O Tailscale aparece no Android como uma VPN. */
    fun tailscaleLigado(): Boolean {
        val redes = contexto.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        return redes.getNetworkCapabilities(redes.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
    }
}
