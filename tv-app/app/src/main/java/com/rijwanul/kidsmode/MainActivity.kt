package com.rijwanul.kidsmode

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.FileProvider
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * KidsMode for Android TV: the TV page (a GitHub Pages site) full screen, with no browser around it.
 * Back and the remote do nothing. The app is a Home (launcher) app, so pressing Home returns here.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val tvUrl = BuildConfig.TV_URL
    private val origin: String = Uri.parse(tvUrl).let { "${it.scheme}://${it.host}" }
    // the page learns how many times the TV has started, to apply the default timer after a full power-off
    private val pageUrl: String by lazy {
        val n = Kiosk.bootCount(this)
        if (n == null) tvUrl else Uri.parse(tvUrl).buildUpon().appendQueryParameter("boot", n.toString()).build().toString()
    }

    // standby (the remote's power button) is not a restart, so tell the page when the screen goes off and on (and for how long)
    // the screensaver (daydream) keeps the screen on, so it has its own pair of signals
    private var manualOpen = false // opened by hand from the app drawer (not by the watchdog or at boot)
    private var updating = false
    // the application's window manager, not the activity's: an overlay tied to the activity would go away with it
    private val overlayWm by lazy { applicationContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager }
    private var inOverlay = false // the page sits in a tiny window over other apps (the app is behind YouTube, say)
    private var overlayFull = false
    private var overlayKeys = false // the overlay window takes the remote's keys (a "keep open" message waits for a button)
    private var inFront = false // resumed and visible
    private var broughtForward = false // a message or nudge pulled us in front of the TV's Home screen
    private var screenOffAt = 0L
    private var saverAt = 0L
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val now = System.currentTimeMillis()
            val js = when (i.action) {
                Intent.ACTION_SCREEN_OFF -> { screenOffAt = now; "window.kmScreen&&window.kmScreen('off')" }
                Intent.ACTION_DREAMING_STARTED -> { saverAt = now; "window.kmSaver&&window.kmSaver('start')" }
                Intent.ACTION_DREAMING_STOPPED -> {
                    val ran = if (saverAt > 0L) now - saverAt else 0L
                    saverAt = 0L
                    "window.kmSaver&&window.kmSaver('stop',$ran)"
                }
                else -> {
                    val off = if (screenOffAt > 0L) now - screenOffAt else 0L
                    screenOffAt = 0L
                    "window.kmScreen&&window.kmScreen('on',$off)"
                }
            }
            web.evaluateJavascript(js, null)
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        // keep the page running at full speed while another app (YouTube, say) is on screen, or the timers and the connection stall
        if (Build.VERSION.SDK_INT >= 26) web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        manualOpen = isByHand(intent)
        web.setBackgroundColor(Color.BLACK)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true // the pairing code and the timer live in local storage
            mediaPlaybackRequiresUserGesture = false // videos start without anyone pressing OK
            allowFileAccess = false
            allowContentAccess = false
        }
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClient() {
            // the TV page has no links; never let the WebView wander off to another site
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                return !(u.scheme == "https" && u.host == Uri.parse(tvUrl).host)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                if (manualOpen) { manualOpen = false; announceOpen() }
            }

            // if Android took the page's process away while it was in the background, start again instead of closing the app
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w("KidsMode", "page process gone (crashed=" + detail.didCrash() + ")")
                runOnUiThread { recreate() }
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showOffline(view)
            }
        }
        installBridge()
        registerReceiver(screenReceiver, IntentFilter().apply { addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_DREAMING_STARTED); addAction(Intent.ACTION_DREAMING_STOPPED) })
        web.loadUrl(pageUrl)
        setContentView(web)
        web.requestFocus()
        hideBars()
        if (!Kiosk.isPaused(this)) Kiosk.startWatchdog(this)
    }

    /** The page can ask the app to leave kiosk (a parent presses a button on the phone). Only our own site may. */
    private fun installBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "KidsModeApp", setOf(origin)) { _, message: WebMessageCompat, _, _, _ ->
            val d = message.data ?: return@addWebMessageListener
            when {
                d == "resume" -> Kiosk.resume(this)
                d == "release" -> runOnUiThread { stopLock(); Kiosk.releaseDeviceOwner(this) }
                d == "sticky:on" -> runOnUiThread { Kiosk.setSticky(this, true); Kiosk.startWatchdog(this); lockIfStrict() }
                d == "sticky:off" -> runOnUiThread { Kiosk.setSticky(this, false); stopLock() }
                d.startsWith("update:") -> runOnUiThread { startUpdate(d.removePrefix("update:")) }
                d == "front" -> runOnUiThread { bringForward(false) }
                d == "front:keys" -> runOnUiThread { bringForward(true) }
                d == "back" -> runOnUiThread { sendBack() }
                d.startsWith("pause:") -> d.removePrefix("pause:").toLongOrNull()?.let { stepAside(it) }
            }
        }
    }

    // strict mode only: lock the TV to this app while kiosk is on
    private fun lockIfStrict() {
        if (!Kiosk.isDeviceOwner(this) || !Kiosk.isSticky(this) || Kiosk.isPaused(this)) return
        try {
            Kiosk.allowLockTask(this)
            startLockTask()
        } catch (_: Exception) {
            // not allowed on this TV: the normal kiosk behavior still applies
        }
    }

    private fun stopLock() {
        try { stopLockTask() } catch (_: Exception) { /* not locked */ }
    }

    // a break, or a timer running in Timer-only mode: let go of the TV and show its normal Home screen
    private fun stepAside(seconds: Long) {
        if (seconds < 1 || seconds > Kiosk.MAX_PAUSE_SECONDS) return
        runOnUiThread {
            Kiosk.pauseForSeconds(this, seconds)
            stopLock()
            // already behind another app (YouTube, say): only the window changes, the screen is left alone
            if (inFront) openOtherHome()
        }
    }

    private fun isByHand(i: Intent?): Boolean =
        i != null && i.action == Intent.ACTION_MAIN && (i.hasCategory(Intent.CATEGORY_LAUNCHER) || i.hasCategory(Intent.CATEGORY_LEANBACK_LAUNCHER))

    @Suppress("DEPRECATION")
    private fun installedVersion(): Long = try {
        val p = packageManager.getPackageInfo(packageName, 0)
        if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    } catch (_: Exception) { 0L }

    // someone opened KidsMode from the app drawer: the page may offer an update
    private fun announceOpen() {
        web.evaluateJavascript("window.kmOpened&&window.kmOpened(" + installedVersion() + ")", null)
    }

    private fun updateStatus(state: String) {
        web.evaluateJavascript("window.kmUpdate&&window.kmUpdate('" + state + "')", null)
    }

    // download the new APK from this project's GitHub releases and hand it to Android's installer (the person still taps Install)
    private fun startUpdate(url: String) {
        if (!url.startsWith("https://github.com/rijwanul/KidsMode/releases/download/")) return
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            updateStatus("allow") // Android asks once: allow KidsMode to install apps
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) { /* no such settings page on this TV */ }
            return
        }
        if (updating) return
        updating = true
        updateStatus("downloading")
        Thread {
            try {
                val f = File(File(cacheDir, "updates").apply { mkdirs() }, "KidsMode-TV.apk")
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 15000
                c.readTimeout = 30000
                if (c.responseCode != 200) throw Exception("http " + c.responseCode)
                c.inputStream.use { i -> f.outputStream().use { o -> i.copyTo(o) } }
                if (f.length() < 100000L) throw Exception("too small")
                runOnUiThread { installApk(f) }
            } catch (e: Exception) {
                Log.w("KidsMode", "update failed: " + e.message)
                runOnUiThread { updateStatus("failed") }
            } finally {
                updating = false
            }
        }.start()
    }

    private fun installApk(f: File) {
        try {
            Kiosk.pauseForSeconds(this, 600) // the watchdog must not pull KidsMode back over the installer
            stopLock()
            val uri = FileProvider.getUriForFile(this, "$packageName.files", f)
            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            updateStatus("ready")
        } catch (e: Exception) {
            Log.w("KidsMode", "installer did not open: " + e.message)
            Kiosk.resume(this)
            updateStatus("failed")
        }
    }

    // a message, reward or nudge arrived while we are stepped aside: come to the front so it can be seen (best effort: Android may refuse
    // unless KidsMode may display over other apps or is the Home app)
    private fun bringForward(keys: Boolean) {
        if (inFront) return
        if (inOverlay) { overlaySize(true, keys); return } // the page grows over the other app, which keeps playing
        broughtForward = true
        try { startActivity(Kiosk.launchIntent(this)) } catch (_: Exception) { broughtForward = false }
    }

    // the message is over: go back to what was on screen, but only if we were the one who came forward and the break is still running
    private fun sendBack() {
        if (inOverlay) { overlaySize(false); return }
        if (!broughtForward) return
        broughtForward = false
        if (Kiosk.isPaused(this)) openOtherHome()
    }

    // ---- the page in an overlay window --------------------------------------------------------------------------------------
    // While another app is on screen the page moves into a 1 pixel window drawn over it (needs "Display over other apps"). An app with
    // a visible window is rarely removed by Android, and the page is not treated as hidden, so the timers, the nudge and the
    // connection keep running. For a message or nudge the window grows to the full screen; it never takes focus or touches, so the
    // other app keeps playing and its remote keeps working.
    @Suppress("DEPRECATION")
    private fun overlayParams(full: Boolean, keys: Boolean): WindowManager.LayoutParams {
        val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
        val size = if (full) WindowManager.LayoutParams.MATCH_PARENT else 1
        var flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        if (!keys) flags = flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        val p = WindowManager.LayoutParams(size, size, type, flags, PixelFormat.TRANSLUCENT)
        p.gravity = Gravity.TOP or Gravity.START
        return p
    }

    private fun moveToOverlay() {
        if (inOverlay || !Kiosk.canOverlay(this)) return
        try {
            (web.parent as? ViewGroup)?.removeView(web)
            overlayWm.addView(web, overlayParams(false, false))
            inOverlay = true
            overlayFull = false
            overlayKeys = false
            web.onResume()
            web.resumeTimers()
        } catch (e: Exception) {
            Log.w("KidsMode", "overlay did not open: " + e.message)
            inOverlay = false
            try { (web.parent as? ViewGroup)?.removeView(web); setContentView(web) } catch (_: Exception) { /* nothing more to do */ }
        }
    }

    private fun moveToActivity() {
        if (!inOverlay) return
        try { overlayWm.removeViewImmediate(web) } catch (_: Exception) { /* already gone */ }
        inOverlay = false
        overlayFull = false
        overlayKeys = false
        (web.parent as? ViewGroup)?.removeView(web)
        setContentView(web)
        web.requestFocus()
    }

    private fun overlaySize(full: Boolean, keys: Boolean = false) {
        if (!inOverlay || (full == overlayFull && keys == overlayKeys)) return
        overlayFull = full
        overlayKeys = keys
        try { overlayWm.updateViewLayout(web, overlayParams(full, keys)); if (keys) web.requestFocus() } catch (e: Exception) { Log.w("KidsMode", "overlay resize failed: " + e.message) }
    }

    override fun onStart() {
        super.onStart()
        moveToActivity()
    }

    override fun onStop() {
        super.onStop()
        moveToOverlay()
    }

    private fun openOtherHome() {
        try {
            Kiosk.otherHome(this)?.let { startActivity(it) }
        } catch (_: Exception) {
            // no other launcher: the kids stay on the KidsMode page until the window ends
        }
    }

    private fun showOffline(view: WebView) {
        val html = "<html><body style='background:#0f1b3d;color:#fff;font-family:sans-serif;display:flex;" +
            "align-items:center;justify-content:center;height:100vh;margin:0;text-align:center'>" +
            "<div><h1>No internet connection</h1><p>KidsMode will try again in a moment.</p></div>" +
            "<script>setTimeout(function(){location.href='$pageUrl'},8000)</script></body></html>"
        view.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    private fun hideBars() {
        @Suppress("DEPRECATION")
        web.systemUiVisibility = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideBars()
    }

    // Back does nothing. (The remote's Home button goes to the Home app, which is this app when it is chosen as Home.)
    override fun onKeyDown(code: Int, ev: KeyEvent): Boolean =
        if (code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_MENU) true else super.onKeyDown(code, ev)

    @Deprecated("Back is disabled on purpose")
    override fun onBackPressed() {}

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (isByHand(intent)) announceOpen()
        setIntent(intent)
        hideBars()
    }

    override fun onResume() {
        super.onResume()
        inFront = true
        web.onResume()
        web.resumeTimers()
        hideBars()
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        // The Home button lands here because KidsMode is the Home app. During a break, or with Sticky off, send the kids on
        // to the TV's real Home screen. Opening KidsMode from the app drawer is not a Home press: it always opens.
        val homePress = intent?.hasCategory(Intent.CATEGORY_HOME) == true
        setIntent(Intent(Intent.ACTION_MAIN))
        if (homePress && (Kiosk.isPaused(this) || !Kiosk.isSticky(this))) { openOtherHome(); return }
        lockIfStrict()
    }

    // While the app steps aside (a break, a timer window, or Sticky off) the page keeps running, so the phone can still
    // reach it (extend, end the break, turn Sticky back on). The page itself pauses any video first.
    override fun onPause() {
        inFront = false
        if (Kiosk.isSticky(this) && !Kiosk.isPaused(this)) web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        try { unregisterReceiver(screenReceiver) } catch (_: Exception) { /* not registered */ }
        if (inOverlay) { try { overlayWm.removeViewImmediate(web) } catch (_: Exception) { /* already gone */ }; inOverlay = false }
        web.destroy()
        super.onDestroy()
    }
}
