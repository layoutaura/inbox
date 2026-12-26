/**
 * LayoutAura Inbox SDK for Android (Kotlin) — v2.1.0
 * Drop this single file into your Android app (no Maven wait required!).
 * Direct download / import reference:
 *   https://cdn.jsdelivr.net/gh/layoutaura/inbox@main/sdk/kotlin/LayoutAuraInbox.kt
 *
 * Uses zero third-party dependencies (standard HttpURLConnection + org.json + WebView).
 */
package com.layoutaura.inbox

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class InboxNotification(
    val id: String,
    val type: String,
    val title: String,
    val body: String,
    val badge: String,
    val url: String,
    val read: Boolean,
    val pinned: Boolean,
    val archived: Boolean,
    val createdAt: String
)

data class InboxFeedResponse(
    val unread: Int,
    val hasMore: Boolean,
    val nextCursor: String?,
    val items: List<InboxNotification>
)

class LayoutAuraInboxClient(
    private val clientId: String,
    private val userId: String = "",
    private val platform: String = "android",
    private val userHash: String = "",
    private val apiBase: String = "https://layoutaura.com/api"
) {
    private val base = apiBase.trimEnd('/')

    /** Build hosted embed URL for Android WebView */
    fun embedUrl(theme: String = "light", accent: String = ""): String {
        val b = Uri.parse(base.removeSuffix("/api") + "/embed/inbox").buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("platform", platform)
            .appendQueryParameter("theme", theme)
        if (userId.isNotEmpty()) b.appendQueryParameter("user_id", userId)
        if (userHash.isNotEmpty()) b.appendQueryParameter("user_hash", userHash)
        if (accent.isNotEmpty()) b.appendQueryParameter("accent", accent)
        return b.build().toString()
    }

    /** Fetch paginated notifications (call on Dispatchers.IO / background thread) */
    fun fetchFeed(tab: String = "all", cursor: String = "", limit: Int = 20): InboxFeedResponse {
        val qs = buildString {
            append("client_id=").append(enc(clientId))
            append("&platform=").append(enc(platform))
            append("&tab=").append(enc(tab))
            append("&limit=").append(limit)
            if (userId.isNotEmpty()) append("&user_id=").append(enc(userId))
            if (userHash.isNotEmpty()) append("&user_hash=").append(enc(userHash))
            if (cursor.isNotEmpty()) append("&cursor=").append(enc(cursor))
        }
        val conn = (URL("$base/inbox/feed?$qs").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10000
            readTimeout = 15000
        }
        val text = conn.inputStream.bufferedReader().use(BufferedReader::readText)
        conn.disconnect()
        val json = JSONObject(text)
        val arr = json.optJSONArray("items") ?: JSONArray()
        val items = (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            InboxNotification(
                id = o.optString("id"),
                type = o.optString("type", "alert"),
                title = o.optString("title"),
                body = o.optString("body"),
                badge = o.optString("badge"),
                url = o.optString("url"),
                read = o.optBoolean("read", false),
                pinned = o.optBoolean("pinned", false),
                archived = o.optBoolean("archived", false),
                createdAt = o.optString("created_at")
            )
        }
        return InboxFeedResponse(
            unread = json.optInt("unread", 0),
            hasMore = json.optBoolean("has_more", false),
            nextCursor = if (json.isNull("next_cursor")) null else json.optString("next_cursor"),
            items = items
        )
    }

    /** Persist state action: read | unread | archive | unarchive | delete | snooze */
    fun setState(id: String, action: String, hours: Int? = null): Boolean {
        val payload = JSONObject().apply {
            put("client_id", clientId)
            put("user_id", userId)
            put("id", id)
            put("action", action)
            if (userHash.isNotEmpty()) put("user_hash", userHash)
            if (hours != null) put("hours", hours)
        }
        val conn = (URL("$base/inbox/state").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            connectTimeout = 10000
            readTimeout = 15000
        }
        OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
        val ok = conn.responseCode in 200..299
        conn.disconnect()
        return ok
    }

    fun markRead(id: String = "all"): Boolean = setState(id, "read")
    fun markUnread(id: String): Boolean = setState(id, "unread")
    fun archive(id: String = "all"): Boolean = setState(id, "archive")
    fun snooze(id: String, hours: Int = 1): Boolean = setState(id, "snooze", hours)
    fun delete(id: String): Boolean = setState(id, "delete")

    /** Create a ready-to-mount Android WebView displaying the live SSE inbox */
    @SuppressLint("SetJavaScriptEnabled")
    fun createWebView(
        context: Context,
        theme: String = "light",
        accent: String = "",
        onDeepLink: ((String) -> Unit)? = null
    ): WebView = WebView(context).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val target = request?.url?.toString() ?: return false
                if (onDeepLink != null && !target.startsWith(base.removeSuffix("/api"))) {
                    onDeepLink(target)
                    return true
                }
                return false
            }
        }
        loadUrl(embedUrl(theme = theme, accent = accent))
    }

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")
}
