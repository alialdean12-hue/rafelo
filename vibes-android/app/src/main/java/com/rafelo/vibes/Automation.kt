package com.rafelo.vibes

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.cancellation.CancellationException
import kotlin.random.Random

/**
 * The queue runner. Runs on the main thread (WebView calls must), and keeps all state here
 * so a page reload or navigation inside vibes.ai never loses the queue.
 */
class Automation(
    private val scope: CoroutineScope,
    private val prefs: Prefs,
    private val host: Host,
) {
    interface Host {
        /** Runs JS in the page (agent already injected) and returns the JSON result. */
        suspend fun js(call: String): String
        suspend fun fetchBlob(url: String): Pair<String, String>?
        val saver: MediaSaver
        fun pageUrl(): String?
        /** Last frame of the last saved video (or of [pageVideoUrl] read in the page), as a data URL. */
        suspend fun lastFrame(pageVideoUrl: String?): String?
        /** Picture for an ingredient kind (character / style / scene) as a data URL, or null. */
        fun ingredient(kind: String): String?
        /** True only when the browser is on vibes.ai — we never type anywhere else. */
        fun onSite(): Boolean
        fun offSite()
        fun log(msg: String)
        fun progress(done: Int, total: Int, status: String)
        fun runningChanged(running: Boolean, paused: Boolean)
        fun finished(ok: Int, failed: Int)
    }

    private var job: Job? = null
    @Volatile var paused = false
        private set
    val running get() = job?.isActive == true

    /** Address of the first video of the previous prompt (for scene linking). */
    private var lastVideoUrl: String? = null

    /** Media we already saved this session, so a result is never downloaded twice. */
    private val saved = HashSet<String>()

    fun start(fromIndex: Int) {
        if (running) return
        val prompts = prefs.promptList()
        if (prompts.isEmpty()) { host.log(Strings.noPrompts); return }
        paused = false
        job = scope.launch {
            host.runningChanged(true, false)
            try {
                runQueue(prompts, fromIndex.coerceIn(0, prompts.size))
            } catch (e: CancellationException) {
                host.log(Strings.stopped)
            } catch (e: Exception) {
                host.log("⚠️ ${e.message}")
            } finally {
                host.runningChanged(false, false)
            }
        }
    }

    fun togglePause() {
        if (!running) return
        paused = !paused
        host.log(if (paused) Strings.paused else Strings.resumed)
        host.runningChanged(true, paused)
    }

    fun stop() { job?.cancel() }

    private suspend fun waitWhilePaused() { while (paused) delay(500) }

    /** Pauses the queue while the browser is not on vibes.ai (e.g. on a Facebook page). */
    private suspend fun ensureOnSite() {
        while (!host.onSite()) {
            if (!paused) {
                paused = true
                host.log("⛔ ${Strings.offSite}")
                host.runningChanged(true, true)
                host.offSite()
            }
            delay(1_000)
            waitWhilePaused()
        }
    }

    private suspend fun runQueue(prompts: List<String>, from: Int) {
        val total = prompts.size
        var ok = 0
        var failed = 0
        for (i in from until total) {
            waitWhilePaused()
            prefs.nextIndex = i
            val body = listOf(prefs.prefix.trim(), prompts[i], prefs.suffix.trim())
                .filter { it.isNotEmpty() }.joinToString(" ")
            // vibes.ai reads the format from the prompt itself.
            val kind = if (prefs.mediaType == "image") "image" else "video"
            val text = if (prefs.aspect.isBlank()) body else "Create $kind with aspect ratio ${prefs.aspect}: $body"
            host.progress(i, total, "▶ ${i + 1}/$total")
            host.log("▶ [${i + 1}/$total] $text")

            if (prefs.chainScenes && i > from && lastVideoUrl != null) linkPreviousScene()
            addIngredients()

            var success = false
            for (attempt in 0..prefs.retries) {
                ensureOnSite()
                if (attempt > 0) {
                    host.log("🔁 ${Strings.retry} $attempt")
                    delay(5_000)
                }
                success = runOne(text, i)
                if (success) break
            }
            if (success) ok++ else { failed++; host.log("❌ ${Strings.failed} #${i + 1}") }
            prefs.nextIndex = i + 1
            host.progress(i + 1, total, "✔ ${i + 1}/$total")

            if (i < total - 1) {
                val lo = minOf(prefs.delayMin, prefs.delayMax)
                val hi = maxOf(prefs.delayMin, prefs.delayMax)
                val wait = if (hi > lo) Random.nextInt(lo, hi + 1) else lo
                host.log("🕐 ${Strings.waiting} $wait s")
                repeat(wait) { waitWhilePaused(); delay(1_000) }
            }
        }
        prefs.nextIndex = 0
        host.log("🏁 ${Strings.finished}: ✔ $ok  ❌ $failed")
        host.finished(ok, failed)
    }

    /** Submits one prompt, waits for new media to appear and settle, then saves it. */
    private suspend fun runOne(text: String, index: Int): Boolean {
        val before = HashSet<String>()
        jsonArray(host.js("__rafelo.snapshot()"))?.let { a -> for (k in 0 until a.length()) before.add(a.getString(k)) }
        before.addAll(saved)

        ensureOnSite()
        val sub = jsonObj(host.js("__rafelo.submit(${JSONObject.quote(text)}, ${prefs.useEnter})"))
        if (sub == null || !sub.optBoolean("ok")) {
            val err = sub?.optString("error") ?: "no page"
            host.log("⚠️ ${if (err == "text-not-set") Strings.textNotSet else Strings.noInput} ($err)")
            return false
        }
        if (sub.optString("via") == "button-pending") {
            delay(700)
            val send = jsonObj(host.js("__rafelo.send()"))
            if (send == null || !send.optBoolean("ok")) { host.log("⚠️ ${Strings.noSend}"); return false }
        }
        // The site empties its prompt box when it accepts a prompt. If the text is still there,
        // the click did not submit: try Enter once, then report instead of waiting for nothing.
        delay(3_000)
        val quoted = JSONObject.quote(text)
        if (jsonObj(host.js("__rafelo.inputHas($quoted)"))?.optBoolean("has") == true) {
            host.js(if (prefs.useEnter) "__rafelo.send()" else "__rafelo.enter()")
            delay(3_000)
            if (jsonObj(host.js("__rafelo.inputHas($quoted)"))?.optBoolean("has") == true) {
                host.log("⚠️ ${Strings.notAccepted}")
                return false
            }
        }
        host.log("📨 ${Strings.sent}")

        val start = System.currentTimeMillis()
        var lastChange = start
        var known = emptyList<Pair<String, String>>()
        val timeoutMs = prefs.timeoutSec * 1000L
        val stableMs = prefs.stableSec * 1000L
        delay(3_000)
        while (scope.isActive) {
            waitWhilePaused()
            val st = jsonObj(host.js("__rafelo.state()"))
            val now = System.currentTimeMillis()
            if (st != null) {
                val media = st.optJSONArray("media") ?: JSONArray()
                val fresh = ArrayList<Pair<String, String>>()
                for (k in 0 until media.length()) {
                    val m = media.getJSONObject(k)
                    val url = m.getString("url")
                    val type = m.optString("type")
                    if (url !in before && wanted(type)) fresh.add(url to type)
                }
                if (fresh != known) { known = fresh; lastChange = now }
                val busy = st.optBoolean("busy")
                val stable = now - lastChange >= stableMs
                val enough = known.size >= prefs.perPrompt
                // Some pages always show a spinner somewhere, so "enough + stable" is also done.
                if (known.isNotEmpty() && stable && (enough || !busy)) break
            }
            if (now - start > timeoutMs) {
                host.log("⏱ ${Strings.timeout}")
                return if (known.isNotEmpty()) save(known, index, text) else false
            }
            delay(2_000)
        }
        return save(known, index, text)
    }

    /** Waits for a page task started with setStartFrame / addIngredient. Returns null on success. */
    private suspend fun waitPageTask(): String? {
        val start = System.currentTimeMillis()
        while (System.currentTimeMillis() - start < 70_000) {
            delay(1_000)
            val st = jsonObj(host.js("__rafelo.sfState()"))?.optString("state").orEmpty()
            if (st == "done") return null
            if (st.startsWith("error")) return st
        }
        return "timeout"
    }

    /** Attaches the character / style / scene pictures through the ingredients menu. */
    private suspend fun addIngredients() {
        for (kind in Ingredients.kinds) {
            val data = host.ingredient(kind) ?: continue
            ensureOnSite()
            host.log("🧩 ${Strings.ingredientAdding} $kind")
            host.js("__rafelo.addIngredient('$kind', ${JSONObject.quote(data)})")
            val err = waitPageTask()
            if (err == null) host.log("🧩 ✅ $kind") else host.log("⚠️ ${Strings.ingredientFailed} $kind: $err")
            delay(800)
        }
    }

    /** Puts the previous clip's last frame as this clip's start frame. Failure is logged, not fatal. */
    private suspend fun linkPreviousScene() {
        ensureOnSite()
        host.log("🔗 ${Strings.linking}")
        val frame = host.lastFrame(lastVideoUrl)
        if (frame.isNullOrEmpty()) { host.log("⚠️ ${Strings.linkFailed}: no frame"); return }
        host.js("__rafelo.setStartFrame(${JSONObject.quote(frame)})")
        val err = waitPageTask()
        if (err == null) { host.log("🔗 ${Strings.linked}"); delay(1_000) } else host.log("⚠️ ${Strings.linkFailed}: $err")
    }

    private fun wanted(type: String) = when (prefs.mediaType) {
        "video" -> type == "video"
        "image" -> type == "image"
        else -> true
    }

    private suspend fun save(all: List<Pair<String, String>>, index: Int, text: String): Boolean {
        host.log("✨ ${Strings.results}: ${all.size}")
        // vibes.ai makes several versions per prompt; keep only as many as the user wants.
        all.drop(prefs.perPrompt).forEach { saved.add(it.first) }
        val items = all.take(prefs.perPrompt.coerceAtLeast(1))
        items.firstOrNull { it.second == "video" }?.let { lastVideoUrl = it.first }
        if (!prefs.autoDownload) { items.forEach { saved.add(it.first) }; return true }
        var any = false
        items.forEachIndexed { n, (url, _) ->
            val base = "%03d_%s_%d".format(index + 1, slug(text), n + 1)
            try {
                val path = if (url.startsWith("blob:")) {
                    val (data, mime) = host.fetchBlob(url) ?: error("blob")
                    host.saver.saveDataUrl(data, base, prefs.project, mime)
                } else {
                    host.saver.saveUrl(url, base, prefs.project, host.pageUrl())
                }
                saved.add(url)
                any = true
                host.log("⬇️ $path")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                host.log("⚠️ ${Strings.downloadFailed}: ${e.message}")
            }
        }
        return any
    }

    companion object {
        fun slug(s: String) = MediaSaver.safe(s).replace(' ', '_').take(40)
        fun jsonObj(s: String?): JSONObject? = try {
            if (s == null || s == "null") null else JSONObject(s)
        } catch (e: Exception) { null }
        fun jsonArray(s: String?): JSONArray? = try {
            if (s == null || s == "null") null else JSONArray(s)
        } catch (e: Exception) { null }
    }
}
