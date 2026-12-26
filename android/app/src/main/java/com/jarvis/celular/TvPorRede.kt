package com.jarvis.celular

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.math.BigInteger
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.RSAPrivateCrtKey
import java.security.spec.PKCS8EncodedKeySpec
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Fala direto com a TV Box pelo Wi-Fi de casa, sem o computador: o mesmo
 * protocolo do adb, com uma chave só deste celular. Na primeira vez, a TV
 * pergunta à pessoa se pode; aqui não há como pular essa pergunta.
 */
class TvPorRede(private val contexto: Context) {
    private class Canal { val saida = ByteArrayOutputStream(); @Volatile var remoto = 0; @Volatile var ok = false; val fim = CountDownLatch(1) }

    private var ligada: Socket? = null
    private var endereco = ""
    @Volatile private var estado = SEM_RESPOSTA
    @Volatile private var pronta = CountDownLatch(1)
    private val canais = ConcurrentHashMap<Int, Canal>()
    private var numero = 0

    /** @return "pronta", "permitir" (a TV está perguntando), "ocupada" (o computador está com ela) ou "sem-resposta" */
    @Synchronized fun ligar(ip: String): String {
        if (!vizinho(ip)) return SEM_RESPOSTA
        if (ligada?.isClosed == false && endereco == ip && estado != SEM_RESPOSTA) {
            if (estado == PERMITIR) pronta.await(1500, TimeUnit.MILLISECONDS)
            return estado
        }
        desligar()
        val nova = Socket()
        try {
            nova.connect(InetSocketAddress(ip, PORTA), 2500)
            nova.tcpNoDelay = true
            nova.keepAlive = true
        } catch (e: Exception) {
            nova.close()
            return SEM_RESPOSTA
        }
        ligada = nova
        endereco = ip
        pronta = CountDownLatch(1)
        thread(isDaemon = true) { ouvir(nova) }
        try { mandar(nova, CNXN, 0x01000000, 256 * 1024, "host::\u0000".toByteArray()) } catch (e: Exception) { desligar(); return SEM_RESPOSTA }
        pronta.await(4000, TimeUnit.MILLISECONDS)
        // Aceitou a ligação e ficou muda: a TV Box atende um de cada vez, e já há outro com ela
        if (estado == SEM_RESPOSTA) { desligar(); return OCUPADA }
        return estado
    }

    @Synchronized fun desligar() {
        try { ligada?.close() } catch (e: Exception) { /* já fechada */ }
        ligada = null
        estado = SEM_RESPOSTA
    }

    /** Um comando na TV. Vários podem correr ao mesmo tempo. @return null se ela não respondeu */
    fun comando(ip: String, texto: String, ms: Long): String? {
        if (ligar(ip) != PRONTA) return null
        val rede = ligada ?: return null
        val canal = Canal()
        val id = synchronized(this) { ++numero }
        canais[id] = canal
        return try {
            mandar(rede, OPEN, id, 0, "exec:$texto\u0000".toByteArray())
            val chegou = canal.fim.await(ms, TimeUnit.MILLISECONDS)
            if (!chegou && canal.remoto != 0) mandar(rede, CLSE, id, canal.remoto, VAZIO)
            if (chegou && canal.ok) synchronized(canal.saida) { canal.saida.toString("UTF-8") } else null
        } catch (e: Exception) {
            desligar()
            null
        } finally {
            canais.remove(id)
        }
    }

    private fun ouvir(rede: Socket) {
        var tentouChave = false
        try {
            val entrada = DataInputStream(rede.getInputStream().buffered())
            val cabeca = ByteArray(24)
            while (true) {
                entrada.readFully(cabeca)
                val c = ByteBuffer.wrap(cabeca).order(ByteOrder.LITTLE_ENDIAN)
                val tipo = c.int; val um = c.int; val dois = c.int; val tamanho = c.int
                if (tamanho < 0 || tamanho > 1024 * 1024) return
                val dados = ByteArray(tamanho).also { entrada.readFully(it) }
                if (estado != PRONTA) android.util.Log.i("JarvisTv", "chegou ${Integer.toHexString(tipo)}")
                when (tipo) {
                    CNXN -> { estado = PRONTA; pronta.countDown() }
                    AUTH -> if (um == 1) {
                        if (!tentouChave) { tentouChave = true; mandar(rede, AUTH, 2, 0, assinar(dados)) }
                        else { mandar(rede, AUTH, 3, 0, chavePublica()); estado = PERMITIR }
                    }
                    OKAY -> canais[dois]?.let { it.remoto = um; it.ok = true }
                    WRTE -> {
                        val canal = canais[dois]
                        if (canal != null) synchronized(canal.saida) { if (canal.saida.size() < LIMITE) canal.saida.write(dados) }
                        mandar(rede, if (canal != null) OKAY else CLSE, dois, um, VAZIO)
                    }
                    CLSE -> canais[dois]?.let { if (it.ok) mandar(rede, CLSE, dois, um, VAZIO); it.fim.countDown() }
                }
            }
        } catch (e: Exception) {
            // A TV dormiu, a rede mudou ou foi desligada aqui. Só o tipo da falha, nunca o que passou
            if (ligada === rede) android.util.Log.w("JarvisTv", "${e.javaClass.simpleName} em ${e.stackTrace.firstOrNull { it.className.contains("jarvis") }?.methodName}")
        } finally {
            try { rede.close() } catch (e: Exception) { /* já fechada */ }
            if (ligada === rede || ligada == null) { estado = SEM_RESPOSTA; pronta.countDown(); canais.values.forEach { it.ok = false; it.fim.countDown() } }
        }
    }

    private fun mandar(rede: Socket, tipo: Int, um: Int, dois: Int, dados: ByteArray) {
        val soma = dados.sumOf { it.toInt() and 0xFF }
        val pacote = ByteBuffer.allocate(24 + dados.size).order(ByteOrder.LITTLE_ENDIAN).putInt(tipo).putInt(um).putInt(dois).putInt(dados.size).putInt(soma).putInt(tipo.inv()).put(dados).array()
        synchronized(rede) { rede.getOutputStream().apply { write(pacote); flush() } }
    }

    // ─── A chave deste celular ───────

    /** Fica na área privada do aplicativo, que não entra em cópia de segurança. */
    private val chave: RSAPrivateCrtKey by lazy {
        val guardado = contexto.getSharedPreferences("tv", Context.MODE_PRIVATE)
        val feita = guardado.getString("chave", null)?.let { Base64.decode(it, Base64.NO_WRAP) } ?: KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair().private.encoded.also {
            guardado.edit().putString("chave", Base64.encodeToString(it, Base64.NO_WRAP)).commit()
        }
        KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(feita)) as RSAPrivateCrtKey
    }

    /** O sorteio que a TV manda já vale como um SHA-1 pronto. */
    private fun assinar(sorteio: ByteArray): ByteArray = Signature.getInstance("NONEwithRSA").run { initSign(chave); update(SHA1 + sorteio); sign() }

    /** O formato próprio do adb para a chave pública. */
    private fun chavePublica(): ByteArray {
        val n = chave.modulus
        val palavra = BigInteger.ONE.shiftLeft(32)
        val b = ByteBuffer.allocate(4 + 4 + 256 + 256 + 4).order(ByteOrder.LITTLE_ENDIAN)
        b.putInt(64)
        b.putInt(palavra.subtract(n.modInverse(palavra)).toInt())
        for (valor in listOf(n, BigInteger.ONE.shiftLeft(4096).mod(n))) { var resto = valor; repeat(64) { b.putInt(resto.toInt()); resto = resto.shiftRight(32) } }
        b.putInt(chave.publicExponent.toInt())
        return "${Base64.encodeToString(b.array(), Base64.NO_WRAP)} jarvis@celular\u0000".toByteArray()
    }

    /**
     * Os endereços deste celular no Wi-Fi. A rede da operadora e a VPN também usam
     * endereços 10.x: elas nunca entram aqui, senão a busca sairia de casa.
     */
    private fun noWifi(): List<String> {
        val redes = contexto.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        return redes.allNetworks.filter { r -> redes.getNetworkCapabilities(r)?.let { it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) } == true }
            .flatMap { redes.getLinkProperties(it)?.linkAddresses.orEmpty() }.map { it.address }.filterIsInstance<Inet4Address>().mapNotNull { it.hostAddress }.filter(::deCasa)
    }
    private fun vizinho(ip: String) = deCasa(ip) && noWifi().any { it.substringBeforeLast('.') == ip.substringBeforeLast('.') }

    /** Aparelhos do Wi-Fi atual que aceitam esse tipo de controle. Só quando a pessoa pede. */
    fun procurar(): List<String> {
        val meus = noWifi()
        val achados = ConcurrentHashMap.newKeySet<String>()
        val fila = Executors.newFixedThreadPool(64)
        for (base in meus.map { it.substringBeforeLast('.') }.distinct()) for (n in 1..254) fila.execute {
            val ip = "$base.$n"
            if (ip !in meus) try { Socket().use { it.connect(InetSocketAddress(ip, PORTA), 1000) }; achados.add(ip) } catch (e: Exception) { /* não é uma TV */ }
        }
        fila.shutdown()
        fila.awaitTermination(8, TimeUnit.SECONDS)
        return achados.sorted()
    }

    companion object {
        const val PRONTA = "pronta"
        const val PERMITIR = "permitir"
        const val OCUPADA = "ocupada"
        const val SEM_RESPOSTA = "sem-resposta"
        private const val PORTA = 5555
        private const val LIMITE = 12 * 1024 * 1024
        private const val CNXN = 0x4e584e43
        private const val AUTH = 0x48545541
        private const val OPEN = 0x4e45504f
        private const val OKAY = 0x59414b4f
        private const val CLSE = 0x45534c43
        private const val WRTE = 0x45545257
        private val VAZIO = ByteArray(0)
        private val SHA1 = byteArrayOf(0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14)
        private val CASA = Regex("^(192\\.168|10\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}$")

        /** Nunca aponta para a internet. */
        fun deCasa(ip: String) = CASA.matches(ip) && ip.split(".").all { it.toInt() < 256 }
    }
}
