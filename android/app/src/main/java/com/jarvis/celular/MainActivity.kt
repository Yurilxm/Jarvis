package com.jarvis.celular

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import java.util.Locale
import kotlin.concurrent.thread

/**
 * O Jarvis roda no computador; aqui fica a tela dele. As telas vêm do painel,
 * então computador e celular mostram sempre a mesma conversa. O aplicativo
 * cuida da conexão, do microfone e da voz, e não guarda nada além do endereço
 * e do cookie do pareamento.
 */
class MainActivity : Activity() {
    private lateinit var pagina: WebView
    private lateinit var conexao: View
    private lateinit var aviso: TextView
    private var voz: TextToSpeech? = null
    private var vozPronta = false
    private var origem: String? = null
    private var falhou = false
    private var recemPareado = false
    @Volatile private var naFrente = false
    private var tentativas = 0
    private val aparelho by lazy { Aparelho(this) }
    private var pedidoMicrofone: PermissionRequest? = null
    private val preferencias by lazy { getSharedPreferences("conexao", MODE_PRIVATE) }

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        setContentView(R.layout.inicio)
        pagina = findViewById(R.id.pagina)
        conexao = findViewById(R.id.conexao)
        aviso = findViewById(R.id.aviso)
        prepararPagina()
        voz = TextToSpeech(this) { resultado ->
            val idioma = if (resultado == TextToSpeech.SUCCESS) voz?.setLanguage(Locale.forLanguageTag("pt-BR")) else null
            vozPronta = idioma != null && idioma >= TextToSpeech.LANG_AVAILABLE
        }

        val campo = findViewById<EditText>(R.id.endereco)
        findViewById<Button>(R.id.cabo).setOnClickListener { conectar(Endereco.CABO) }
        findViewById<Button>(R.id.rede).setOnClickListener {
            val rede = Endereco.daRede(campo.text.toString())
            if (rede == null) aviso.text = "Esse não é um endereço do Tailscale. Ele termina em .ts.net e aparece no computador com: jarvis celular tailscale"
            else conectar(rede)
        }
        findViewById<Button>(R.id.ligar).setOnClickListener { ligarComputador() }
        mostrarLigar()
        if (parearPeloCabo(intent)) return
        preferencias.getString("origem", null)?.let {
            if (it != Endereco.CABO) campo.setText(it.removePrefix("https://"))
            conectar(it)
        }
    }

    override fun onNewIntent(novo: Intent) {
        super.onNewIntent(novo)
        parearPeloCabo(novo)
    }

    /**
     * O computador abre o aplicativo pelo cabo já com o código. Outro aplicativo
     * também poderia mandar um, mas ele só serve se o computador o gerou agora.
     */
    private fun parearPeloCabo(pedido: Intent): Boolean {
        val codigo = pedido.getStringExtra("codigo")?.takeIf { Regex("^[0-9]{6}$").matches(it) } ?: return false
        pedido.removeExtra("codigo")
        recemPareado = true
        conectar(Endereco.CABO, "#codigo=$codigo&nome=${Uri.encode(Build.MODEL)}")
        return true
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun prepararPagina() {
        pagina.setBackgroundColor(getColor(R.color.fundo))
        pagina.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        pagina.addJavascriptInterface(Ponte(), "JarvisApp")
        pagina.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, pedido: WebResourceRequest): Boolean {
                if (Endereco.mesmaOrigem(pedido.url.toString(), origem)) return false
                abrirFora(pedido.url) // link de tarefa ou README: no navegador
                return true
            }

            override fun onReceivedError(view: WebView, pedido: WebResourceRequest, erro: WebResourceError) {
                if (pedido.isForMainFrame) desconectado()
            }

            override fun onReceivedHttpError(view: WebView, pedido: WebResourceRequest, resposta: WebResourceResponse) {
                if (pedido.isForMainFrame) desconectado()
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (falhou || !Endereco.mesmaOrigem(url, origem)) return
                CookieManager.getInstance().flush() // senão, fechar logo depois perderia o pareamento
                preferencias.edit().putString("origem", origem).apply()
                tentativas = 0
                conexao.visibility = View.GONE
                pagina.visibility = View.VISIBLE
            }
        }
        pagina.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(pedido: PermissionRequest) {
                val soMicrofone = pedido.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                if (!soMicrofone || !Endereco.mesmaOrigem(pedido.origin.toString().trimEnd('/'), origem)) return pedido.deny()
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return pedido.grant(pedido.resources)
                pedidoMicrofone = pedido
                requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MICROFONE)
            }
        }
    }

    override fun onRequestPermissionsResult(codigo: Int, permissoes: Array<out String>, respostas: IntArray) {
        val pedido = pedidoMicrofone ?: return
        pedidoMicrofone = null
        if (codigo == MICROFONE && respostas.firstOrNull() == PackageManager.PERMISSION_GRANTED) pedido.grant(pedido.resources) else pedido.deny()
    }

    private fun conectar(destino: String, dados: String = "") {
        origem = destino
        falhou = false
        aviso.text = "Conectando…"
        pagina.loadUrl("$destino/celular$dados") // já pareado, o painel abre direto
    }

    private fun mostrarLigar() {
        findViewById<View>(R.id.ligar).visibility = if (preferencias.contains("mac")) View.VISIBLE else View.GONE
    }

    /** Só funciona no Wi-Fi de casa: o sinal não atravessa a internet. */
    private fun ligarComputador() {
        val mac = preferencias.getString("mac", null) ?: return
        val difusao = preferencias.getString("difusao", null) ?: return
        aviso.text = "Chamando o computador… Pode levar até dois minutos."
        thread {
            val enviado = Acordar.enviar(mac, difusao)
            runOnUiThread {
                if (!enviado) aviso.text = "Não consegui enviar o sinal. O celular precisa estar no Wi-Fi de casa."
                else {
                    tentativas = 12
                    pagina.postDelayed({ tentarDeNovo() }, 10000)
                }
            }
        }
    }

    private fun tentarDeNovo() {
        if (tentativas <= 0 || !falhou || !naFrente) return
        tentativas--
        origem?.let { conectar(it) }
    }

    private fun desconectado() {
        falhou = true
        if (tentativas > 0) {
            pagina.visibility = View.GONE
            conexao.visibility = View.VISIBLE
            aviso.text = "Esperando o computador ligar. Se ele pedir senha, entre nele uma vez."
            pagina.postDelayed({ tentarDeNovo() }, 10000)
            return
        }
        pagina.visibility = View.GONE
        conexao.visibility = View.VISIBLE
        aviso.text = if (origem == Endereco.CABO) "Não alcancei o computador. Confira o cabo, abra o painel e rode no computador: jarvis celular cabo"
        else "Não alcancei o computador. Confira se ele está ligado, com o painel aberto, e se o Tailscale está ativo nos dois."
    }

    private fun abrirFora(url: Uri) {
        if (url.scheme != "https" && url.scheme != "http") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (e: android.content.ActivityNotFoundException) {
            // sem navegador instalado: não há o que abrir
        }
    }

    /** Ao voltar ao aplicativo, o canal de mensagens pode ter caído. */
    override fun onRestart() {
        super.onRestart()
        // onNewIntent vem logo depois e pode trazer um código; recarregar em seguida o cancelaria
        pagina.post {
            if (!recemPareado) origem?.let { conectar(it) }
            recemPareado = false
        }
    }

    override fun onResume() {
        super.onResume()
        naFrente = true
    }

    override fun onPause() {
        naFrente = false
        super.onPause()
    }

    override fun onStop() {
        voz?.stop()
        super.onStop()
    }

    override fun onDestroy() {
        voz?.shutdown()
        aparelho.parar()
        pagina.destroy()
        super.onDestroy()
    }

    /** O que a página pode pedir ao aparelho. Só o painel carrega aqui; outros sites abrem no navegador. */
    private inner class Ponte {
        @JavascriptInterface
        fun falar(texto: String) {
            if (vozPronta) voz?.speak(texto.take(1500), TextToSpeech.QUEUE_ADD, null, "jarvis")
        }

        @JavascriptInterface
        fun calar() {
            voz?.stop()
        }

        /** Lista fechada de ações. @return o que aconteceu, em palavras */
        @JavascriptInterface
        fun fazer(acao: String, alvo: String): String = aparelho.fazer(acao, alvo, naFrente)

        /** Para poder ligar o computador depois, com ele desligado. */
        @JavascriptInterface
        fun guardarComputador(mac: String, difusao: String) {
            if (!Acordar.valido(mac, difusao)) return
            preferencias.edit().putString("mac", mac).putString("difusao", difusao).apply()
            runOnUiThread { mostrarLigar() }
        }
    }

    private companion object {
        const val MICROFONE = 1
    }
}
