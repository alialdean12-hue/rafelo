package com.rafelo.vibes

import android.annotation.SuppressLint
import android.app.Dialog
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume

class MainActivity : AppCompatActivity(), Automation.Host {

    private lateinit var prefs: Prefs
    private lateinit var web: WebView
    private lateinit var status: TextView
    private lateinit var bar: ProgressBar
    private lateinit var btnRun: Button
    private lateinit var btnStop: Button
    private lateinit var agentJs: String
    private lateinit var automation: Automation
    override lateinit var saver: MediaSaver

    private val logLines = ArrayList<String>()
    private val blobWaiters = ConcurrentHashMap<String, CompletableDeferred<Pair<String, String>>>()
    private val blobIds = AtomicInteger()
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val pickFiles = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray())
        fileCallback = null
    }
    private val openPanel = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        updateIdle()
    }
    private val openStory = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        status.text = ""
        updateIdle()
        if (r.resultCode == RESULT_OK && !automation.running) {
            AlertDialog.Builder(this)
                .setTitle(R.string.story_ready_title)
                .setMessage(getString(R.string.story_ready_msg, prefs.promptList().size, prefs.project))
                .setPositiveButton(R.string.btn_start) { _, _ -> automation.start(0) }
                .setNegativeButton(R.string.later, null)
                .show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        Strings.init(this)
        prefs = Prefs(this)
        prefs.migrate()
        agentJs = assets.open("agent.js").bufferedReader().use { it.readText() }

        web = findViewById(R.id.web)
        status = findViewById(R.id.status)
        bar = findViewById(R.id.progress)
        btnRun = findViewById(R.id.btnRun)
        btnStop = findViewById(R.id.btnStop)

        setupWebView(web)
        findViewById<android.widget.FrameLayout>(R.id.webBox).addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            applyDesktopLayout()
        }
        loadSavedLog()
        saver = MediaSaver(this) { web.settings.userAgentString }
        automation = Automation(lifecycleScope, prefs, this)

        btnRun.setOnClickListener { onRunPressed() }
        btnStop.setOnClickListener { automation.stop() }
        findViewById<Button>(R.id.btnPanel).setOnClickListener {
            openPanel.launch(Intent(this, PanelActivity::class.java))
        }
        findViewById<Button>(R.id.btnPick).setOnClickListener { showPickMenu() }
        findViewById<Button>(R.id.btnLog).setOnClickListener { showLog() }
        findViewById<Button>(R.id.btnHome).setOnClickListener { web.loadUrl(prefs.startUrl) }
        findViewById<Button>(R.id.btnStory).setOnClickListener {
            openStory.launch(Intent(this, StoryActivity::class.java))
        }
        findViewById<Button>(R.id.btnFilm).setOnClickListener { showFilmDialog() }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else {
            CookieKeeper.restore(this)
            web.loadUrl(prefs.startUrl)
        }
        updateIdle()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        CookieKeeper.save(this)
        saveLog()
    }

    // The log survives app restarts so a report always contains the last run.
    private fun logFile() = java.io.File(filesDir, "log.txt")
    private fun saveLog() {
        try { logFile().writeText(logLines.takeLast(400).joinToString("\n")) } catch (_: Exception) { }
    }
    private fun loadSavedLog() {
        try {
            val f = logFile()
            if (f.exists()) { logLines.addAll(f.readLines().filter { it.isNotBlank() }); logLines.add("—— app restarted ——") }
        } catch (_: Exception) { }
    }

    override fun onDestroy() {
        automation.stop()
        web.destroy()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- WebView

    /** Chrome-like user agent: drops the WebView marker so Meta's login page treats us as a browser. */
    private fun browserUserAgent(default: String): String =
        default.replace("; wv)", ")").replace(Regex("Version/\\d+(\\.\\d+)* "), "")

    private val desktopUa =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    /**
     * Desktop mode: the browser view itself is made 1024 "CSS pixels" wide and scaled down to fit
     * the screen, so vibes.ai lays out its full computer interface whatever its viewport tag says.
     */
    private val desktopWidthCss = 1024

    private fun applyDesktopLayout() {
        val box = findViewById<android.widget.FrameLayout>(R.id.webBox)
        val w = box.width
        val h = box.height
        if (w == 0 || h == 0) return
        val lp = web.layoutParams as android.widget.FrameLayout.LayoutParams
        val target = (desktopWidthCss * resources.displayMetrics.density).toInt()
        val scale = w.toFloat() / target
        val (nw, nh, sc) = if (prefs.desktopMode && scale < 1f) Triple(target, (h / scale).toInt(), scale)
        else Triple(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        web.pivotX = 0f
        web.pivotY = 0f
        web.scaleX = sc
        web.scaleY = sc
        // Anchor to the physical left edge. With the Arabic (right-to-left) interface the default
        // "start" gravity is the right edge, which pushed the wide page off screen (blank page).
        val gravity = android.view.Gravity.LEFT or android.view.Gravity.TOP
        if (lp.width != nw || lp.height != nh || lp.gravity != gravity) {
            lp.width = nw
            lp.height = nh
            lp.gravity = gravity
            web.layoutParams = lp
        }
    }

    private fun currentUserAgent(): String =
        if (prefs.desktopMode) desktopUa else browserUserAgent(WebSettings.getDefaultUserAgent(this))

    private fun setDesktopMode(on: Boolean) {
        prefs.desktopMode = on
        web.settings.userAgentString = currentUserAgent()
        applyDesktopLayout()
        toast(getString(if (on) R.string.desktop_on else R.string.desktop_off))
        web.loadUrl(prefs.startUrl)
    }

    /** Records the pages a login visits (host + path only, never tokens) so problems can be shared. */
    private fun trail(tag: String, url: String?) {
        val u = Uri.parse(url ?: return)
        val t = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        logLines.add("$t  $tag ${u.host}${u.path ?: ""}")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configure(w: WebView) {
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = currentUserAgent()
            // Pinch to zoom (needed when the page is laid out at computer width).
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true)
    }

    private fun setupWebView(w: WebView) {
        configure(w)
        w.addJavascriptInterface(Bridge(), "RafeloBridge")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                handleExternal(request.url)

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                trail("🌐", url)
                bar.isIndeterminate = !automation.running
            }

            override fun onPageFinished(view: WebView, url: String?) {
                view.evaluateJavascript(agentJs, null)
                CookieManager.getInstance().flush()
                followLogin(url)
                if (!automation.running) updateIdle()
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                openPopup(resultMsg)
                return true
            }

            override fun onShowFileChooser(
                webView: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams,
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                val type = params.acceptTypes.firstOrNull { it.isNotBlank() } ?: "*/*"
                pickFiles.launch(type)
                return true
            }
        }
        w.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType).substringBeforeLast('.')
            lifecycleScope.launch {
                try {
                    val path = if (url.startsWith("blob:")) {
                        val (data, mime) = fetchBlob(url) ?: error("blob")
                        saver.saveDataUrl(data, name, prefs.project, mime)
                    } else saver.saveUrl(url, name, prefs.project, w.url)
                    log("⬇️ $path")
                    toast(getString(R.string.saved_to, path))
                } catch (e: Exception) {
                    log("⚠️ ${Strings.downloadFailed}: ${e.message}")
                }
            }
        }
    }

    /**
     * Web links stay inside. Links that try to hand the login over to the Facebook / Instagram
     * apps (intent://, fb://) are kept in the browser too, otherwise the login never returns here.
     */
    private fun handleExternal(uri: Uri): Boolean {
        val scheme = uri.scheme ?: return false
        if (scheme == "http" || scheme == "https" || scheme == "about" || scheme == "blob" || scheme == "data") return false
        if (scheme == "intent") {
            try {
                val intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                intent.getStringExtra("browser_fallback_url")?.let { web.loadUrl(it) }
            } catch (_: Exception) { }
            return true
        }
        if (scheme in setOf("mailto", "tel", "market")) {
            try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) { }
        }
        return true // fb://, instagram://, fb-messenger:// … ignored
    }

    // ------------------------------------------------------------ Meta login

    private var loginFlow = false
    private var loginRetries = 0

    private fun isVibes(host: String?) = host != null && (host == siteHost() || host.endsWith(".${siteHost()}"))
    private fun siteHost(): String = (Uri.parse(prefs.startUrl).host ?: "vibes.ai").removePrefix("www.")

    private fun isMetaHome(uri: Uri): Boolean {
        val h = uri.host ?: return false
        val social = h.endsWith("facebook.com") || h.endsWith("instagram.com")
        val path = uri.path ?: ""
        return social && (path.isEmpty() || path == "/" || path == "/home.php" || path == "/home")
    }

    /**
     * vibes.ai logs in through auth.meta.com. Inside an app the Facebook step sometimes lands on
     * the Facebook home page instead of coming back; when that happens we restart the vibes login,
     * which now passes straight through because Facebook is already signed in.
     */
    private fun followLogin(url: String?) {
        val uri = Uri.parse(url ?: return)
        val h = uri.host ?: return
        when {
            h.endsWith("auth.meta.com") || h.endsWith("auth.meta.ai") || (uri.path ?: "").contains("meta-oidc") -> loginFlow = true
            isVibes(h) -> { loginFlow = false; loginRetries = 0 }
            loginFlow && isMetaHome(uri) -> {
                loginFlow = false
                if (loginRetries == 0) {
                    // Facebook is signed in now; a second pass usually goes straight through.
                    loginRetries++
                    toast(getString(R.string.login_returning))
                    web.loadUrl("https://${siteHost()}/api/meta-oidc/start")
                } else {
                    loginRetries = 0
                    showLoginHelp()
                }
            }
        }
    }

    private fun showLoginHelp() {
        AlertDialog.Builder(this)
            .setTitle(R.string.login_help_title)
            .setMessage(R.string.login_help_msg)
            .setPositiveButton(if (prefs.desktopMode) R.string.desktop_turn_off else R.string.desktop_turn_on) { _, _ ->
                setDesktopMode(!prefs.desktopMode)
            }
            .setNeutralButton(R.string.log_share) { _, _ -> shareLog() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> web.loadUrl(prefs.startUrl) }
            .show()
    }

    /** Login flows (Meta / Facebook) may open a popup window; show it in a full-screen dialog. */
    @SuppressLint("SetJavaScriptEnabled")
    private fun openPopup(resultMsg: Message) {
        val popup = WebView(this)
        configure(popup)
        val dialog = Dialog(this, android.R.style.Theme_Material_Light_NoActionBar)
        popup.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = handleExternal(request.url)
            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                trail("🪟", url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                val uri = Uri.parse(url ?: return)
                when {
                    isVibes(uri.host) -> { dialog.dismiss(); web.loadUrl(url) }
                    isMetaHome(uri) -> { dialog.dismiss(); loginFlow = true; followLogin(url) }
                }
            }
        }
        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) {
                dialog.dismiss()
            }
        }
        dialog.setContentView(popup, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        dialog.setOnDismissListener { popup.destroy() }
        dialog.show()
        (resultMsg.obj as WebView.WebViewTransport).webView = popup
        resultMsg.sendToTarget()
    }

    inner class Bridge {
        @JavascriptInterface fun config(): String = prefs.jsConfig()

        @JavascriptInterface fun picked(kind: String, selector: String) = runOnUiThread {
            if (selector.isEmpty()) { toast(getString(R.string.pick_cancelled)); return@runOnUiThread }
            when (kind) {
                "input" -> prefs.inputSelector = selector
                "send" -> prefs.sendSelector = selector
                "busy" -> prefs.busySelector = selector
            }
            log("🎯 $kind = $selector")
            toast(getString(R.string.pick_saved))
        }

        @JavascriptInterface fun blobData(id: String, dataUrl: String, mime: String) {
            blobWaiters.remove(id)?.complete(dataUrl to mime)
        }
    }

    // ------------------------------------------------------------ Automation.Host

    override suspend fun js(call: String): String = suspendCancellableCoroutine { c ->
        val code = "$agentJs\n;(function(){try{return $call;}catch(e){return null;}})()"
        web.evaluateJavascript(code) { if (c.isActive) c.resume(it ?: "null") }
    }

    override suspend fun fetchBlob(url: String): Pair<String, String>? {
        val id = "b" + blobIds.incrementAndGet()
        val waiter = CompletableDeferred<Pair<String, String>>()
        blobWaiters[id] = waiter
        js("__rafelo.fetchBlob(${org.json.JSONObject.quote(url)}, '$id')")
        val r = withTimeoutOrNull(180_000) { waiter.await() }
        blobWaiters.remove(id)
        return r?.takeIf { it.first.isNotEmpty() }
    }

    override fun pageUrl(): String? = web.url

    override fun ingredient(kind: String): String? = Ingredients.dataUrl(this, kind)

    override suspend fun lastFrame(pageVideoUrl: String?): String? {
        saver.lastVideoUri?.let { uri -> FrameGrabber.lastFrame(this, uri)?.let { return it } }
        val url = pageVideoUrl ?: return null
        // No downloaded file: read the frame inside the page.
        js("__rafelo.lastFrame(${org.json.JSONObject.quote(url)})")
        repeat(60) {
            kotlinx.coroutines.delay(500)
            val st = Automation.jsonObj(js("__rafelo.frameState()")) ?: return@repeat
            if (st.optBoolean("ready")) return Automation.jsonObj(js("__rafelo.takeFrame()"))?.optString("frame")
            if (st.optString("error").isNotEmpty() && st.optString("error") != "null") return null
        }
        return null
    }

    override fun onSite(): Boolean = isVibes(Uri.parse(web.url ?: "").host)

    override fun offSite() {
        AlertDialog.Builder(this)
            .setTitle(R.string.offsite_title)
            .setMessage(getString(R.string.offsite_msg, siteHost()))
            .setPositiveButton(R.string.offsite_go) { _, _ -> web.loadUrl(prefs.startUrl) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    override fun log(msg: String) {
        val t = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        logLines.add("$t  $msg")
        if (logLines.size > 2000) logLines.subList(0, 500).clear()
        status.text = msg
    }

    override fun progress(done: Int, total: Int, status: String) {
        bar.isIndeterminate = false
        bar.max = total
        bar.progress = done
    }

    override fun runningChanged(running: Boolean, paused: Boolean) {
        btnRun.text = getString(
            when {
                !running -> R.string.btn_start
                paused -> R.string.btn_resume
                else -> R.string.btn_pause
            }
        )
        btnStop.isEnabled = running
        if (running && !paused) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (!running) updateIdle()
    }

    override fun finished(ok: Int, failed: Int) {
        if (FilmMaker(this).clips(prefs.project, true).size >= 2) showFilmDialog()
    }

    // ------------------------------------------------------------------- Film

    private fun showFilmDialog() {
        if (automation.running) { toast(getString(R.string.film_wait)); return }
        val input = android.widget.EditText(this).apply {
            setText(prefs.project)
            hint = getString(R.string.lbl_project)
        }
        val firstOnly = android.widget.CheckBox(this).apply {
            text = getString(R.string.film_first_only)
            isChecked = true
        }
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setPadding(50, 20, 50, 0)
            addView(TextView(this@MainActivity).apply { text = getString(R.string.film_help) })
            addView(input)
            addView(firstOnly)
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.film_title)
            .setView(box)
            .setPositiveButton(R.string.film_make) { _, _ ->
                makeFilm(input.text.toString().trim().ifEmpty { prefs.project }, firstOnly.isChecked)
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun makeFilm(project: String, firstOnly: Boolean) {
        val maker = FilmMaker(this)
        val clips = maker.clips(project, firstOnly)
        if (clips.size < 2) { toast(getString(R.string.film_not_enough, clips.size)); return }
        bar.isIndeterminate = true
        log("🎞️ ${getString(R.string.film_working, clips.size)}")
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        lifecycleScope.launch {
            try {
                val path = maker.make(project, clips)
                log("🎬 $path")
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(R.string.film_done)
                    .setMessage(path)
                    .setPositiveButton(android.R.string.ok, null)
                    .show()
            } catch (e: Exception) {
                log("⚠️ ${getString(R.string.film_failed)}: ${e.message}")
            } finally {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                updateIdle()
            }
        }
    }

    // --------------------------------------------------------------------- UI

    private fun updateIdle() {
        if (automation.running) return
        val n = prefs.promptList().size
        val next = prefs.nextIndex
        bar.isIndeterminate = false
        bar.max = maxOf(n, 1)
        bar.progress = next.coerceAtMost(n)
        btnStop.isEnabled = false
        btnRun.text = getString(R.string.btn_start)
        if (logLines.isEmpty() || status.text.isNullOrEmpty()) status.text = getString(R.string.status_ready, n)
    }

    private fun onRunPressed() {
        if (automation.running) { automation.togglePause(); return }
        val n = prefs.promptList().size
        if (n == 0) {
            toast(getString(R.string.log_no_prompts))
            openPanel.launch(Intent(this, PanelActivity::class.java))
            return
        }
        val next = prefs.nextIndex
        if (next in 1 until n) {
            AlertDialog.Builder(this)
                .setMessage(getString(R.string.resume_question, next + 1, n))
                .setPositiveButton(R.string.resume_continue) { _, _ -> automation.start(next) }
                .setNegativeButton(R.string.resume_restart) { _, _ -> automation.start(0) }
                .show()
        } else automation.start(0)
    }

    private fun showPickMenu() {
        val items = arrayOf(
            getString(R.string.pick_input),
            getString(R.string.pick_send),
            getString(R.string.pick_busy),
            getString(R.string.pick_test),
            getString(R.string.pick_reset),
            getString(if (prefs.desktopMode) R.string.desktop_turn_off else R.string.desktop_turn_on),
            getString(R.string.report_item),
        )
        AlertDialog.Builder(this)
            .setTitle(R.string.pick_title)
            .setItems(items) { _, which ->
                when (which) {
                    0 -> startPick("input")
                    1 -> startPick("send")
                    2 -> startPick("busy")
                    3 -> lifecycleScope.launch {
                        val r = Automation.jsonObj(js("__rafelo.test()"))
                        val msg = if (r == null) getString(R.string.test_no_page) else getString(
                            R.string.test_result,
                            if (r.optBoolean("input")) "✅" else "❌",
                            if (r.optBoolean("send")) "✅" else "❌",
                            r.optInt("media"),
                        ) + "\n\n✏️ " + r.optString("inputDesc") + "\n📨 " + r.optString("sendDesc")
                        AlertDialog.Builder(this@MainActivity).setMessage(msg).setPositiveButton(android.R.string.ok, null).show()
                    }
                    4 -> {
                        prefs.inputSelector = ""; prefs.sendSelector = ""; prefs.busySelector = ""
                        toast(getString(R.string.pick_reset_done))
                    }
                    5 -> setDesktopMode(!prefs.desktopMode)
                    6 -> lifecycleScope.launch {
                        val text = Automation.jsonObj(js("__rafelo.report()"))?.optString("text")
                        if (text.isNullOrEmpty()) { toast(getString(R.string.test_no_page)); return@launch }
                        val recent = logLines.takeLast(120).joinToString("\n")
                        val settings = "desktop=${prefs.desktopMode} enter=${prefs.useEnter} perPrompt=${prefs.perPrompt} " +
                            "aspect=${prefs.aspect} type=${prefs.mediaType} chain=${prefs.chainScenes} auto=${prefs.autoDownload} " +
                            "prompts=${prefs.promptList().size} next=${prefs.nextIndex} " +
                            "ingredients=${Ingredients.kinds.filter { Ingredients.has(this@MainActivity, it) }} " +
                            "inputSel=${prefs.inputSelector.isNotEmpty()} sendSel=${prefs.sendSelector.isNotEmpty()} v=${BuildConfig.VERSION_NAME}"
                        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, "Rafelo Vibes report\n# SETTINGS\n$settings\n$text\n\n# LOG\n$recent")
                        }, getString(R.string.report_item)))
                    }
                }
            }
            .show()
    }

    private fun startPick(kind: String) {
        val banner = getString(R.string.pick_banner)
        lifecycleScope.launch { js("__rafelo.pick('$kind', ${org.json.JSONObject.quote(banner)})") }
    }

    private fun showLog() {
        val text = if (logLines.isEmpty()) getString(R.string.log_empty) else logLines.takeLast(300).joinToString("\n")
        val tv = TextView(this).apply {
            setTextIsSelectable(true)
            setPadding(40, 30, 40, 30)
            textSize = 12f
            this.text = text
        }
        val scroll = android.widget.ScrollView(this).apply { addView(tv) }
        AlertDialog.Builder(this)
            .setTitle(R.string.log_title)
            .setView(scroll)
            .setPositiveButton(R.string.log_share) { _, _ -> shareLog() }
            .setNeutralButton(R.string.log_clear) { _, _ -> logLines.clear(); saveLog(); status.text = "" ; updateIdle() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
        scroll.post { scroll.fullScroll(android.view.View.FOCUS_DOWN) }
    }

    private fun shareLog() {
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, logLines.joinToString("\n"))
        }, getString(R.string.log_share)))
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
