package com.rafelo.vibes

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject

/**
 * Keeps the login across app restarts. WebView drops "session" cookies (no expiry) when the
 * app process dies; Meta / vibes.ai use some of those. We snapshot them when the app goes to
 * the background and put back only the ones that went missing on the next cold start.
 */
object CookieKeeper {
    private val hosts = listOf(
        "vibes.ai", "www.vibes.ai", "auth.meta.ai", "www.meta.ai", "auth.meta.com",
        "www.facebook.com", "m.facebook.com", "www.instagram.com",
    )
    private const val KEY = "cookieSnapshot"

    fun save(context: Context) {
        val cm = CookieManager.getInstance()
        val o = JSONObject()
        for (h in hosts) cm.getCookie("https://$h")?.let { if (it.isNotBlank()) o.put(h, it) }
        context.getSharedPreferences("rafelo", Context.MODE_PRIVATE).edit().putString(KEY, o.toString()).apply()
        cm.flush()
    }

    fun restore(context: Context) {
        val raw = context.getSharedPreferences("rafelo", Context.MODE_PRIVATE).getString(KEY, null) ?: return
        val o = try { JSONObject(raw) } catch (e: Exception) { return }
        val cm = CookieManager.getInstance()
        for (h in o.keys()) {
            val url = "https://$h"
            val present = parse(cm.getCookie(url)).keys
            for ((name, value) in parse(o.getString(h))) {
                if (name !in present) cm.setCookie(url, "$name=$value; Path=/; Secure; Max-Age=2592000")
            }
        }
        cm.flush()
    }

    private fun parse(s: String?): Map<String, String> =
        s?.split(';')?.mapNotNull { part ->
            val i = part.indexOf('=')
            if (i <= 0) null else part.substring(0, i).trim() to part.substring(i + 1).trim()
        }?.toMap() ?: emptyMap()
}
