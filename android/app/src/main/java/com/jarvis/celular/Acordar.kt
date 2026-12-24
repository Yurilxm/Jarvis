package com.jarvis.celular

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

/** Wake-on-LAN: a placa de rede do computador desligado reconhece este pacote. */
object Acordar {
    private val MAC = Regex("^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$")
    private val CASA = Regex("^(192\\.168|10\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}$")

    fun valido(mac: String, difusao: String) = MAC.matches(mac) && CASA.matches(difusao)

    fun pacote(mac: String): ByteArray {
        val endereco = mac.split(":").map { it.toInt(16).toByte() }.toByteArray()
        return ByteArray(6) { 0xFF.toByte() } + ByteArray(96) { endereco[it % 6] }
    }

    /** @return false se nenhum envio saiu */
    fun enviar(mac: String, difusao: String): Boolean {
        if (!valido(mac, difusao)) return false
        val dados = pacote(mac)
        var saiu = false
        for (destino in listOf(difusao, "255.255.255.255")) {
            try {
                DatagramSocket().use { rede ->
                    rede.broadcast = true
                    repeat(3) { rede.send(DatagramPacket(dados, dados.size, InetAddress.getByName(destino), 9)) }
                }
                saiu = true
            } catch (e: Exception) {
                // sem Wi-Fi, ou a rede recusou este destino: tenta o outro
            }
        }
        return saiu
    }
}
