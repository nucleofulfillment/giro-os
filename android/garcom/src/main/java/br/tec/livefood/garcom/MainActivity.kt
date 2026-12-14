package br.tec.livefood.garcom

import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/** Abre a tela do garçom em tela cheia. A loja é ligada dentro da própria tela (link do painel) e fica guardada. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val tela = "https://livefood.tec.br/totem/garcom.html"
    private val depois = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // tablet fica deitado, como o totem; no celular vale o lado que o garçom segurar
        if (resources.configuration.smallestScreenWidthDp >= 600) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.settings.userAgentString = web.settings.userAgentString + " LiveFoodGarcom/1"
        web.webViewClient = object : WebViewClient() {
            // só o site do LiveFood abre aqui dentro
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                return !(u.scheme == "https" && u.host == "livefood.tec.br")
            }

            // sem internet na hora de abrir: mostra o aviso e tenta de novo sozinho
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                view.loadDataWithBaseURL(
                    null,
                    "<body style='font-family:sans-serif;text-align:center;padding-top:25vh'><h2>Sem internet</h2><p>Tentando de novo sozinho…</p></body>",
                    "text/html", "utf-8", null
                )
                depois.removeCallbacksAndMessages(null)
                depois.postDelayed({ view.loadUrl(tela) }, 5000)
            }
        }
        setContentView(web)
        web.requestFocus()   // o leitor de cartão é um teclado: a tela precisa estar com o foco
        web.loadUrl(tela)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
        web.requestFocus()
    }

    // o botão voltar não fecha a tela no meio de um lançamento: só manda o app para o fundo
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        moveTaskToBack(true)
    }

    override fun onDestroy() {
        depois.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
