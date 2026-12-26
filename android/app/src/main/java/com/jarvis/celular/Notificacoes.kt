package com.jarvis.celular

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject

/**
 * "Tem mensagem no meu telefone?". Só funciona se a pessoa ligar o acesso nas
 * configurações do Android. O texto vai só ao computador dela, na hora do
 * pedido, e não é guardado. Código de confirmação não sai do celular.
 */
class Notificacoes : NotificationListenerService() {
    override fun onListenerConnected() { atual = this }
    override fun onListenerDisconnected() { atual = null }
    override fun onDestroy() { atual = null; super.onDestroy() }

    companion object {
        @Volatile private var atual: Notificacoes? = null
        private val WHATSAPP = setOf("com.whatsapp", "com.whatsapp.w4b")

        fun permitido(tela: Context): Boolean =
            Settings.Secure.getString(tela.contentResolver, "enabled_notification_listeners").orEmpty().split(":").any { ComponentName.unflattenFromString(it)?.packageName == tela.packageName }

        private val CODIGO = Regex("(?i)(c[óo]digo|code|token|senha|password|otp|verifica[çc])")
        private val NUMERO = Regex("\\b(\\d[ -]?){4,8}\\b|\\b(?=[A-Z0-9]*\\d)[A-Z0-9]{5,8}\\b")

        /** O que impede de ver agora, ou null. */
        private fun problema(tela: Context): String? {
            if (!permitido(tela)) return "O Android só me deixa ver as notificações com a sua permissão. No aplicativo do Jarvis, toque em Ajustes e em Ver notificações."
            if (atual == null) {
                requestRebind(ComponentName(tela, Notificacoes::class.java))
                return "O Android ainda está ligando o acesso às notificações. Peça de novo em alguns segundos."
            }
            return null
        }

        /** Cada notificação com aplicativo, de quem é e o texto, da mais nova para a mais antiga. */
        fun lista(tela: Context, soWhatsApp: Boolean): String {
            problema(tela)?.let { return it }
            val todas = atual?.activeNotifications.orEmpty().filter { !it.isOngoing && it.packageName != tela.packageName && it.notification.visibility != Notification.VISIBILITY_SECRET && (!soWhatsApp || it.packageName in WHATSAPP) }
            // O resumo do grupo repete as outras: só vale quando está sozinho
            val uteis = todas.filter { n -> n.notification.flags and Notification.FLAG_GROUP_SUMMARY == 0 || todas.none { it !== n && it.packageName == n.packageName } }
            val itens = JSONArray()
            uteis.sortedByDescending { it.postTime }.take(20).forEach { n ->
                val dados = n.notification.extras
                val texto = (dados.getCharSequence(Notification.EXTRA_TEXT) ?: dados.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: "").toString()
                val de = conversa(n)
                val sigilo = (CODIGO.containsMatchIn(texto) || CODIGO.containsMatchIn(de)) && (NUMERO.containsMatchIn(texto) || NUMERO.containsMatchIn(de))
                itens.put(JSONObject().put("app", nome(tela, n.packageName)).put("pacote", n.packageName).put("de", if (sigilo) "" else de).put("texto", if (sigilo) "Um código de confirmação. Veja no celular." else texto.take(400)).put("em", n.postTime))
            }
            return "@avisos $itens"
        }

        fun resumo(tela: Context, soWhatsApp: Boolean): String {
            problema(tela)?.let { return it }
            val servico = atual ?: return "O Android ainda está ligando o acesso às notificações. Peça de novo em alguns segundos."
            val todas = servico.activeNotifications.orEmpty().filter { !it.isOngoing && it.packageName != tela.packageName }
            val uteis = todas.filter { it.notification.flags and Notification.FLAG_GROUP_SUMMARY == 0 }
            val zap = uteis.filter { it.packageName in WHATSAPP }
            val conversas = zap.map(::conversa).filter { it.isNotEmpty() }.distinct()
            val doZap = when {
                conversas.isEmpty() -> if (todas.any { it.packageName in WHATSAPP }) "Há mensagens no WhatsApp do celular." else "Nenhuma mensagem pendente no WhatsApp do celular."
                conversas.size == 1 -> "No WhatsApp do celular há mensagem de ${conversas[0]}."
                else -> "No WhatsApp do celular há mensagens em ${conversas.size} conversas: ${conversas.take(5).joinToString(", ")}${if (conversas.size > 5) " e outras" else ""}."
            }
            if (soWhatsApp) return doZap
            val outros = uteis.filter { it.packageName !in WHATSAPP }.groupBy { nome(tela, it.packageName) }.entries.sortedByDescending { it.value.size }
            if (outros.isEmpty() && zap.isEmpty()) return "Não há notificações no celular."
            val lista = outros.take(5).joinToString(", ") { "${it.key}, ${it.value.size}" }
            return listOf(if (zap.isEmpty()) "" else doZap, if (outros.isEmpty()) "" else "${if (zap.isEmpty()) "Notificações do celular" else "Outras"}: $lista${if (outros.size > 5) " e mais ${outros.size - 5} aplicativos" else ""}.").filter { it.isNotEmpty() }.joinToString(" ")
        }

        private fun conversa(n: StatusBarNotification): String {
            val dados = n.notification.extras
            val titulo = dados.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: dados.getCharSequence(Notification.EXTRA_TITLE) ?: ""
            return titulo.toString().replace(Regex("\\s*\\(\\d+ [^)]*\\)\\s*$"), "").trim().take(80)
        }

        private fun nome(tela: Context, pacote: String): String = try {
            tela.packageManager.getApplicationLabel(tela.packageManager.getApplicationInfo(pacote, 0)).toString()
        } catch (e: Exception) { "outro aplicativo" }
    }
}
