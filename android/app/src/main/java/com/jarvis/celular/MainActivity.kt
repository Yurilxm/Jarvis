package com.jarvis.celular

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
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
    private val ligacao by lazy { Conexao(this) }
    @Volatile private var origem: String? = null
    private var procurando = false
    private var aberta = false
    private var falhou = false
    private var recemPareado = false
    @Volatile private var naFrente = false
    private var tentativas = 0
    private var cheia = false
    private var falarAoAbrir = false // chamado como assistente: já abre ouvindo
    private val aparelho by lazy { Aparelho(this) }
    private var pedidoMicrofone: PermissionRequest? = null
    private lateinit var paginaTv: WebView
    private lateinit var telaTv: TelaTv
    /** A pessoa está na tela da TV: achar o computador não a tira de lá, só mostra o botão. */
    private var usandoTv = false
    private var preferirOpcoes = false
    private val preferencias by lazy { getSharedPreferences("conexao", MODE_PRIVATE) }

    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        setContentView(R.layout.inicio)
        pagina = findViewById(R.id.pagina)
        conexao = findViewById(R.id.conexao)
        aviso = findViewById(R.id.aviso)
        prepararPagina()
        paginaTv = findViewById(R.id.tv)
        telaTv = TelaTv(this, paginaTv, object : TelaTv.Pedidos {
            override fun falar(texto: String) { if (vozPronta) voz?.speak(texto.take(1500), TextToSpeech.QUEUE_FLUSH, null, "jarvis-tv") }
            override fun calar() { voz?.stop() }
            override fun temComputador() = preferencias.contains("mac")
            override fun ligarComputador() = Acordar.enviar(preferencias.getString("mac", null) ?: "", preferencias.getString("difusao", null) ?: "")
            override fun vezNaTv(devolver: Boolean) = ligacao.vezNaTv(devolver)
            override fun abrirPainel() { usandoTv = false; telaTv.sair(); procurar() }
            override fun opcoes() { usandoTv = false; telaTv.sair(); preferirOpcoes = true; desconectado() }
        })
        voz = TextToSpeech(this) { resultado ->
            val idioma = if (resultado == TextToSpeech.SUCCESS) voz?.setLanguage(Locale.forLanguageTag("pt-BR")) else null
            vozPronta = idioma != null && idioma >= TextToSpeech.LANG_AVAILABLE
        }

        val campo = findViewById<EditText>(R.id.endereco)
        campo.setText(ligacao.rede?.removePrefix("https://"))
        findViewById<Button>(R.id.tentar).setOnClickListener { procurar() }
        findViewById<Button>(R.id.so_tv).setOnClickListener { preferirOpcoes = false; desconectado() }
        findViewById<Button>(R.id.tailscale).setOnClickListener { packageManager.getLaunchIntentForPackage(TAILSCALE)?.let { startActivity(it) } }
        findViewById<Button>(R.id.outras).setOnClickListener { findViewById<View>(R.id.manual).visibility = View.VISIBLE }
        findViewById<Button>(R.id.rede).setOnClickListener {
            val rede = Endereco.daRede(campo.text.toString())
            if (rede == null) aviso.text = "Esse não é um endereço do Tailscale. Ele termina em .ts.net e aparece no computador com: jarvis celular tailscale"
            else {
                ligacao.rede = rede
                procurar()
            }
        }
        findViewById<Button>(R.id.ligar).setOnClickListener { ligarComputador() }
        mostrarLigar()
        if (Avisos.ligado(this)) Avisos.iniciar(this)
        falarAoAbrir = intent.action == Intent.ACTION_ASSIST
        if (!abrirTv(intent) && !parearPeloCabo(intent)) procurar()
    }

    /** Atalho "TV", ao segurar o ícone: vai direto à televisão, com o computador ligado ou não. */
    private fun abrirTv(pedido: Intent): Boolean {
        if (pedido.action != TV) return false
        irParaTv()
        return true
    }
    private fun irParaTv() {
        preferirOpcoes = false
        desconectado()
        procurar()
    }

    override fun onNewIntent(novo: Intent) {
        super.onNewIntent(novo)
        if (novo.action == Intent.ACTION_ASSIST) falarAoAbrir = true
        if (!abrirTv(novo)) parearPeloCabo(novo)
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
            domStorageEnabled = true // sem isso, localStorage não existe para a página
            mediaPlaybackRequiresUserGesture = false // a resposta falada toca sozinha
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
                aberta = true
                recemPareado = false
                conexao.visibility = View.GONE
                paginaTv.visibility = View.GONE
                preferirOpcoes = false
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

    @Deprecated("Continua valendo nesta versão do Android")
    override fun onActivityResult(codigo: Int, resultado: Int, dados: Intent?) {
        super.onActivityResult(codigo, resultado, dados)
        if (codigo == TelaTv.OUVIR) telaTv.ouviu(if (resultado == RESULT_OK) dados else null)
    }

    override fun onRequestPermissionsResult(codigo: Int, permissoes: Array<out String>, respostas: IntArray) {
        if (codigo == NOTIFICACAO) {
            if (respostas.firstOrNull() == PackageManager.PERMISSION_GRANTED) Avisos.ligar(this)
            return pagina.evaluateJavascript("window.avisosMudaram?.()", null)
        }
        val pedido = pedidoMicrofone ?: return
        pedidoMicrofone = null
        if (codigo == MICROFONE && respostas.firstOrNull() == PackageManager.PERMISSION_GRANTED) pedido.grant(pedido.resources) else pedido.deny()
    }

    /** Rede ou cabo, o que responder. Com a página aberta, só troca se o caminho mudou. */
    private fun procurar() {
        if (procurando || recemPareado) return
        procurando = true
        if (!aberta && !falhou) dizer("Procurando o computador", "Um instante…", false)
        thread {
            val achado = ligacao.procurar()
            if (achado != null) ligacao.levarChave()
            runOnUiThread {
                procurando = false
                if (isDestroyed) return@runOnUiThread
                if (usandoTv) telaTv.computador(achado != null)
                if (achado == null) desconectado()
                else if (usandoTv) { pagina.removeCallbacks(outraVez); pagina.postDelayed(outraVez, 20000) }
                else if (!aberta || achado != origem) conectar(achado)
            }
        }
    }

    private fun dizer(titulo: String, texto: String, opcoes: Boolean) {
        findViewById<TextView>(R.id.titulo).text = titulo
        aviso.text = texto
        val ver = if (opcoes) View.VISIBLE else View.GONE
        findViewById<View>(R.id.tentar).visibility = ver
        findViewById<View>(R.id.outras).visibility = ver
        findViewById<View>(R.id.so_tv).visibility = ver
        findViewById<View>(R.id.tailscale).visibility = if (opcoes && !ligacao.tailscaleLigado() && packageManager.getLaunchIntentForPackage(TAILSCALE) != null) View.VISIBLE else View.GONE
    }

    private fun conectar(destino: String, dados: String = "") {
        origem = destino
        falhou = false
        if (!aberta) dizer("Conectando", if (destino == Endereco.CABO) "Achei o computador pelo cabo." else "Achei o computador pela rede.", false)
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
                    falhou = true
                    pagina.removeCallbacks(outraVez)
                    pagina.postDelayed(outraVez, 10000)
                }
            }
        }
    }

    private fun tentarDeNovo() {
        if (!falhou || !naFrente) return
        if (tentativas > 0) tentativas--
        procurar()
    }

    private fun desconectado() {
        falhou = true
        aberta = false
        if (cheia) mudarTelaCheia(false)
        pagina.visibility = View.GONE
        // Sem o computador, a TV continua funcionando pelo próprio celular
        usandoTv = !preferirOpcoes
        paginaTv.visibility = if (usandoTv) View.VISIBLE else View.GONE
        conexao.visibility = if (usandoTv) View.GONE else View.VISIBLE
        if (usandoTv) telaTv.mostrar()
        mostrarLigar()
        when {
            tentativas > 0 -> dizer("Esperando o computador ligar", "Se ele pedir senha, entre nele uma vez.", true)
            ligacao.rede == null -> { dizer("Falta o endereço do computador", "É uma vez só. Depois o aplicativo abre direto, sem cabo.", true); findViewById<View>(R.id.manual).visibility = View.VISIBLE }
            !ligacao.tailscaleLigado() -> dizer("Não achei o computador", "O Tailscale está desligado neste celular. Ligue-o e eu conecto sozinho.", true)
            else -> dizer("Não achei o computador", "Ele precisa estar ligado, acordado e com o Jarvis aberto. Continuo tentando.", true)
        }
        // Enquanto a tela estiver aberta, tenta sozinho
        pagina.removeCallbacks(outraVez)
        pagina.postDelayed(outraVez, 6000)
    }
    private val outraVez = Runnable { tentarDeNovo() }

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
            if (usandoTv) return@post
            aberta = false // recarrega mesmo no mesmo endereço
            if (!recemPareado) procurar()
            recemPareado = false
        }
    }

    /** Voltou o Wi-Fi ou os dados: não espera a próxima tentativa. */
    private val redeVoltou = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(rede: Network) = runOnUiThread { if (falhou && naFrente) procurar() }
    }

    override fun onStart() {
        super.onStart()
        telaTv.naFrente(true)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(redeVoltou)
    }

    /** A tela do computador é deitada: gira, esconde as barras e não deixa apagar. */
    private fun mudarTelaCheia(ligar: Boolean) {
        cheia = ligar
        requestedOrientation = if (ligar) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (ligar) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(!ligar)
            window.insetsController?.apply {
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (ligar) hide(WindowInsets.Type.systemBars()) else show(WindowInsets.Type.systemBars())
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (ligar) View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY else View.SYSTEM_UI_FLAG_VISIBLE
        }
    }

    @Deprecated("Continua valendo nesta versão do Android")
    override fun onBackPressed() {
        // Primeiro sai da tela cheia ou fecha o que estiver aberto por cima; só depois deixa o aplicativo
        pagina.evaluateJavascript("window.voltar?.() === true") { if (it != "true") moveTaskToBack(true) }
    }

    override fun onResume() {
        super.onResume()
        naFrente = true
        if (falhou) procurar()
    }

    override fun onPause() {
        naFrente = false
        super.onPause()
    }

    override fun onStop() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(redeVoltou)
        voz?.stop()
        telaTv.naFrente(false)
        super.onStop()
    }

    override fun onDestroy() {
        voz?.shutdown()
        aparelho.parar()
        telaTv.fechar()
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

        /** O endereço do computador na rede privada: é o que dispensa o cabo da próxima vez. */
        @JavascriptInterface
        fun guardarRede(nome: String) {
            val endereco = Endereco.daRede(nome) ?: return
            ligacao.rede = endereco
            ligacao.levarChave()
        }

        /** A página ficou sem resposta: o cabo saiu ou a rede mudou. */
        @JavascriptInterface
        fun perdeuContato() = runOnUiThread { if (naFrente) procurar() }

        @JavascriptInterface
        fun telaCheia(ligar: Boolean) = runOnUiThread { mudarTelaCheia(ligar) }

        @JavascriptInterface
        fun versao(): Int = Atualizacao.versao(this@MainActivity)

        /** Baixa do próprio computador; quem confirma a instalação é a pessoa, na tela do Android. */
        @JavascriptInterface
        fun atualizar() = runOnUiThread { origem?.let { Atualizacao.buscar(this@MainActivity, it) } }

        /** Botão "TV" do painel: o controle daqui, que fala direto com ela. */
        @JavascriptInterface
        fun abrirTv() = runOnUiThread { irParaTv() }

        /** A página está pronta: foi aberta para falar? */
        @JavascriptInterface
        fun abriuParaFalar(): Boolean = falarAoAbrir.also { falarAoAbrir = false }

        @JavascriptInterface
        fun podeAbrirDeLonge(): Boolean = Settings.canDrawOverlays(this@MainActivity)

        /** Telas do Android em que só a pessoa decide. */
        @JavascriptInterface
        fun configurar(qual: String) = runOnUiThread {
            val tela = when (qual) {
                "abrir" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
                "notificacoes" -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                "tempo" -> Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:$packageName"))
                "assistente" -> Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)
                else -> return@runOnUiThread
            }
            try { startActivity(tela) } catch (e: android.content.ActivityNotFoundException) { startActivity(Intent(Settings.ACTION_SETTINGS)) }
        }

        @JavascriptInterface
        fun podeVerNotificacoes(): Boolean = Notificacoes.permitido(this@MainActivity)

        @JavascriptInterface
        fun podeMudarTempo(): Boolean = Settings.System.canWrite(this@MainActivity)

        @JavascriptInterface
        fun avisosLigados(): Boolean = Avisos.ligado(this@MainActivity)

        @JavascriptInterface
        fun mudarAvisos(ligar: Boolean) = runOnUiThread {
            if (!ligar) Avisos.desligar(this@MainActivity)
            else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICACAO)
            else Avisos.ligar(this@MainActivity)
            Unit
        }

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
        const val NOTIFICACAO = 2
        const val TV = "com.jarvis.celular.TV"
        const val TAILSCALE = "com.tailscale.ipn"
    }
}
