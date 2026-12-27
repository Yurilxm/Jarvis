package com.jarvis.celular

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

/**
 * O Jarvis sem o computador: controla a TV direto do celular. A página vem
 * dentro do aplicativo e usa as mesmas regras do computador (`src/tv`),
 * copiadas para cá na hora de gerar. Ela não acessa a internet.
 */
@SuppressLint("SetJavaScriptEnabled")
class TelaTv(private val tela: Activity, private val pagina: WebView, private val pedidos: Pedidos) {
    interface Pedidos { fun falar(texto: String); fun calar(); fun ligarComputador(): Boolean; fun abrirPainel(); fun opcoes(); fun temComputador(): Boolean; fun vezNaTv(devolver: Boolean): String? }

    private val tv = TvPorRede(tela.applicationContext)
    private val fila = Executors.newCachedThreadPool()
    private var carregada = false
    private var ouvindo = 0
    private var temPc = false

    init {
        pagina.setBackgroundColor(tela.getColor(R.color.fundo))
        pagina.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false; blockNetworkLoads = false }
        pagina.addJavascriptInterface(Ponte(), "JarvisTv")
        pagina.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, pedido: WebResourceRequest) = true
            // Só existe o que veio dentro do aplicativo: qualquer outro endereço responde "não achei"
            override fun shouldInterceptRequest(view: WebView, pedido: WebResourceRequest): WebResourceResponse {
                val caminho = pedido.url.path.orEmpty().removePrefix("/")
                val tipo = when (caminho.substringAfterLast('.')) { "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; else -> null }
                if (pedido.url.host == CASA && tipo != null && !caminho.contains("..")) try { return WebResourceResponse(tipo, "utf-8", tela.assets.open("tv-celular/$caminho")) } catch (e: java.io.IOException) { /* não existe */ }
                return WebResourceResponse("text/plain", "utf-8", 404, "Nada aqui", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
        }
    }

    fun mostrar() { if (!carregada) { carregada = true; pagina.loadUrl("https://$CASA/index.html") } else avisar("window.voltou?.()") }
    /** Fora da frente por alguns segundos, solta a TV e avisa o computador: ela atende um de cada vez. */
    private val soltar = Runnable { fila.execute { tv.desligar(); pedidos.vezNaTv(true) } }
    fun naFrente(sim: Boolean) { pagina.removeCallbacks(soltar); if (!sim && carregada) pagina.postDelayed(soltar, 15000) }
    /** Foi para o painel ou para as opções: a TV fica livre já, senão a do painel não abriria. */
    fun sair() { if (carregada) { avisar("window.saiu?.()"); pagina.removeCallbacks(soltar); soltar.run() } }
    fun computador(achado: Boolean) { temPc = achado; avisar("window.computador?.($achado)") }
    fun fechar() { pagina.removeCallbacks(soltar); if (carregada) kotlin.concurrent.thread { tv.desligar(); pedidos.vezNaTv(true) }; fila.shutdownNow(); pagina.destroy() }
    private fun avisar(js: String) = tela.runOnUiThread { if (!tela.isDestroyed) pagina.evaluateJavascript(js, null) }
    private fun responder(id: Int, valor: String?) = avisar("window.resposta($id, ${if (valor == null) "null" else JSONObject.quote(valor)})")

    fun ouviu(dados: Intent?) = responder(ouvindo, dados?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull())

    private inner class Ponte {
        @JavascriptInterface fun ligar(id: Int, ip: String) = fila.execute { responder(id, tv.ligar(ip)) }
        @JavascriptInterface fun comando(id: Int, ip: String, texto: String, ms: Int) = fila.execute { responder(id, tv.comando(ip, texto, ms.toLong().coerceIn(500, 60000))) }
        @JavascriptInterface fun carregou() = avisar("window.computador?.($temPc)")
        @JavascriptInterface fun vez(id: Int) = fila.execute { responder(id, pedidos.vezNaTv(false)) }
        @JavascriptInterface fun procurar(id: Int) = fila.execute { responder(id, JSONArray(tv.procurar()).toString()) }
        @JavascriptInterface fun falar(texto: String) = pedidos.falar(texto)
        @JavascriptInterface fun calar() = pedidos.calar()
        @JavascriptInterface fun temComputador() = pedidos.temComputador()
        @JavascriptInterface fun ligarComputador(id: Int) = fila.execute { responder(id, if (pedidos.ligarComputador()) "sim" else "nao") }
        @JavascriptInterface fun abrirPainel() = tela.runOnUiThread { pedidos.abrirPainel() }
        @JavascriptInterface fun opcoes() = tela.runOnUiThread { pedidos.opcoes() }

        /** O reconhecimento de voz do próprio Android; sem o computador, não há outro. */
        @JavascriptInterface fun ouvir(id: Int) = tela.runOnUiThread {
            ouvindo = id
            val pedido = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR").putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true).putExtra(RecognizerIntent.EXTRA_PROMPT, "O que você quer na TV?")
            try { @Suppress("DEPRECATION") tela.startActivityForResult(pedido, OUVIR) } catch (e: android.content.ActivityNotFoundException) { responder(id, null) }
        }
    }

    companion object { const val OUVIR = 41; private const val CASA = "tv.jarvis.invalid" }
}
