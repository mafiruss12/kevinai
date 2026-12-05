package com.kevinia.studio.network

import com.kevinia.studio.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ChatTurn(
    val role: String,
    val content: String,
    val providerUsed: String? = null,
    val modelUsed: String? = null,
    val latencyMs: Long = 0,
    val fallbackCount: Int = 0
)

data class ProviderHealth(
    val priority: Int,
    val name: String,
    val model: String,
    val status: String,
    val avgLatencyMs: Long?,
    val successCount: Int,
    val failureCount: Int
)

/**
 * Client HTTP resilient vers le routeur LLM Kevin IA (Node.js Express ou FastAPI Python).
 * Aucune cle API secrete n'est embarquee dans l'APK Android.
 */
class KevinIaApi(
    private val baseUrl: String = BuildConfig.KEVIN_API_BASE.trimEnd('/')
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    suspend fun sendChat(
        history: List<ChatTurn>,
        mode: String = "general",
        useWebSearch: Boolean = false,
        preferredModel: String = "openrouter/free"
    ): ChatTurn = withContext(Dispatchers.IO) {
        val messagesArr = JSONArray().apply {
            history.takeLast(14).forEach { turn ->
                put(JSONObject().put("role", turn.role).put("content", turn.content))
            }
        }
        val payload = JSONObject()
            .put("messages", messagesArr)
            .put("mode", mode)
            .put("useWebSearch", useWebSearch)
            .put("preferredModel", preferredModel)

        val request = Request.Builder()
            .url("$baseUrl/api/chat")
            .post(payload.toString().toRequestBody(jsonType))
            .build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IllegalStateException("Erreur serveur HTTP ${response.code}")
            }
            val data = JSONObject(raw)
            ChatTurn(
                role = "assistant",
                content = data.optString("content", "Réponse vide."),
                providerUsed = data.optString("providerName", "Routeur Kevin IA"),
                modelUsed = data.optString("modelUsed", "auto"),
                latencyMs = data.optLong("latencyMs", 0L),
                fallbackCount = data.optInt("fallbackCount", 0)
            )
        }
    }

    suspend fun fetchProviders(): List<ProviderHealth> = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url("$baseUrl/api/router/status")
            .get()
            .build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IllegalStateException("Erreur HTTP ${response.code}")
            }
            val root = JSONObject(raw)
            val arr = root.optJSONArray("providers") ?: JSONArray()
            buildList {
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    add(
                        ProviderHealth(
                            priority = item.optInt("priority", i + 1),
                            name = item.optString("name", "Inconnu"),
                            model = item.optString("defaultModel", ""),
                            status = item.optString("status", "unconfigured"),
                            avgLatencyMs = if (item.isNull("avgLatencyMs")) null else item.optLong("avgLatencyMs"),
                            successCount = item.optInt("successCount", 0),
                            failureCount = item.optInt("failureCount", 0)
                        )
                    )
                }
            }
        }
    }

    suspend fun simulateFallback(code: String = "429"): String = withContext(Dispatchers.IO) {
        val payload = JSONObject().put("simulateFault", code)
        val request = Request.Builder()
            .url("$baseUrl/api/router/test-fallback")
            .post(payload.toString().toRequestBody(jsonType))
            .build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException("HTTP ${response.code}")
            val data = JSONObject(raw)
            "${data.optString("providerName")} (${data.optLong("latencyMs")} ms · ${data.optInt("fallbackCount")} bascule)"
        }
    }
}
