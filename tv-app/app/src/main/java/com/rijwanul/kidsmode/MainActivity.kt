package com.rijwanul.kidsmode

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * KidsMode for Android TV: the TV page (a GitHub Pages site) full screen, with no browser around it.
 * Back and the remote do nothing. The app is a Home (launcher) app, so pressing Home returns here.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val tvUrl = BuildConfig.TV_URL
    private val origin: String = Uri.parse(tvUrl).let { "${it.scheme}://${it.host}" }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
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

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showOffline(view)
            }
        }
        installBridge()
        web.loadUrl(tvUrl)
        setContentView(web)
        web.requestFocus()
        hideBars()
        if (!Kiosk.isPaused(this)) Kiosk.startWatchdog(this)
    }

    /** The page can ask the app to leave kiosk (a parent presses a button on the phone). Only our own site may. */
    private fun installBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "KidsModeApp", setOf(origin)) { _, message: WebMessageCompat, _, _, _ ->
            when (message.data) {
                "exit" -> leaveKiosk()
                "resume" -> Kiosk.resume(this)
                "release" -> runOnUiThread { stopLock(); Kiosk.releaseDeviceOwner(this) }
            }
        }
    }

    // strict mode only: lock the TV to this app while kiosk is on
    private fun lockIfStrict() {
        if (!Kiosk.isDeviceOwner(this) || Kiosk.isPaused(this)) return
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

    private fun leaveKiosk() {
        runOnUiThread {
            Kiosk.pauseFor(this)
            stopLock()
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {
                // no Settings app on this TV: the pause still lets a parent use another app
            }
        }
    }

    private fun showOffline(view: WebView) {
        val html = "<html><body style='background:#0f1b3d;color:#fff;font-family:sans-serif;display:flex;" +
            "align-items:center;justify-content:center;height:100vh;margin:0;text-align:center'>" +
            "<div><h1>No internet connection</h1><p>KidsMode will try again in a moment.</p></div>" +
            "<script>setTimeout(function(){location.href='$tvUrl'},8000)</script></body></html>"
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
        hideBars()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        web.resumeTimers()
        hideBars()
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        lockIfStrict()
    }

    // the video stops when the app leaves the screen; the timer is computed from the clock, so it is not fooled
    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }
}
