package com.jarvis.celular

import java.net.URI

/** Os únicos lugares aonde o aplicativo vai: o cabo USB ou a rede privada do Tailscale. */
object Endereco {
    const val CABO = "http://127.0.0.1:4747"
    private val REDE = Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+\\.ts\\.net$")

    /** @return a origem, ou null se o que foi digitado não é um endereço do Tailscale */
    fun daRede(digitado: String): String? {
        val nome = digitado.trim().lowercase().removePrefix("https://").removeSuffix("/")
        return if (REDE.matches(nome)) "https://$nome" else null
    }

    /** Compara a origem inteira: "https://pc.ts.net.site.com" não passa por "https://pc.ts.net". */
    fun mesmaOrigem(url: String?, origem: String?): Boolean {
        if (url == null || origem == null) return false
        return try {
            val a = URI(url)
            val b = URI(origem)
            a.scheme == b.scheme && a.host == b.host && a.port == b.port && a.userInfo == null
        } catch (e: Exception) {
            false
        }
    }
}
