package com.lassodonkey.carpfin;

import android.app.Activity;
import android.content.res.Resources;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * CarpFin for Fire TV / Android TV: a full-screen WebView around the CarpFin web app.
 *
 * If config.xml lists hosted copies (app_urls) it loads the first that answers, so updating the server
 * updates the TV; otherwise (and when none answer) it runs the copy bundled in assets/www.
 * New APKs come from GitHub releases (config.xml update_repo): the web app shows the popup and calls installUpdate().
 */
public class MainActivity extends Activity {
    static String VERSION = "0";
    static int VERSION_CODE = 0;
    private WebView web;
    private boolean loadedRemote;
    private android.widget.FrameLayout root;
    private int[] openingSize; // null: the web app plays its own opening
    private volatile OpeningShow opening;
    private boolean film; // a 4K TV: play the 4K film of the opening

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            VERSION = pi.versionName;
            VERSION_CODE = pi.versionCode;
        } catch (Exception e) {}
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.BLACK));

        // lets `adb forward ... localabstract:webview_devtools_remote_<pid>` + Chrome DevTools inspect the app on the TV
        if (getResources().getBoolean(R.bool.debuggable)) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        // transparent: Fire TV plays <video> on a layer BEHIND the WebView and punches a hole to it;
        // an opaque WebView background hides the picture (sound plays, screen stays dark)
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        root = new android.widget.FrameLayout(this);
        root.addView(web);
        setContentView(root);
        openingSize = Opening.size(this);
        film = OpeningVideo.works(this);
        startOpening();
        hideSystemUi();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        boolean fire = Build.MODEL != null && Build.MODEL.startsWith("AFT");
        s.setUserAgentString(s.getUserAgentString() + (fire ? " BassFin-FireTV/" : " BassFin-AndroidTV/") + VERSION);

        web.addJavascriptInterface(new Native(), "BassFinNative");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                // the hosted app went away mid-load: use the bundled copy
                if (req.isForMainFrame() && loadedRemote) {
                    loadedRemote = false;
                    view.loadUrl("file:///android_asset/www/index.html");
                }
            }
        });
        web.requestFocus();
        pickAndLoad();
    }

    // the opening, over the WebView while the web app starts underneath
    private void startOpening() {
        if (openingSize == null || opening != null) return;
        OpeningVideo.Listener l = new OpeningVideo.Listener() {
            public void onLand() {
                if (!isDestroyed()) js("window.carpSplash && window.carpSplash.land && window.carpSplash.land()", null);
            }

            public void onDone() {
                root.removeView((View) opening);
                opening = null;
                if (!isDestroyed()) js("window.carpSplash && window.carpSplash.gone && window.carpSplash.gone()", null);
            }

            public void onFail() {
                film = false;
                root.removeView((View) opening);
                opening = null;
                startOpening();
            }
        };
        View v = film ? new OpeningVideo(this, l) : new Opening(this, openingSize, l);
        opening = (OpeningShow) v;
        root.addView(v);
    }

    private void pickAndLoad() {
        String[] list = getResources().getStringArray(R.array.app_urls);
        // test builds: `am start ... --es url http://host:port/` opens a staging copy instead
        String over = getIntent() != null ? getIntent().getStringExtra("url") : null;
        if (over != null && getResources().getBoolean(R.bool.debuggable)) list = new String[] { over.endsWith("/") || over.contains("#") ? over : over + "/" };
        final String[] urls = list;
        new Thread(new Runnable() {
            public void run() {
                String hit = null;
                for (String u : urls) {
                    if (reachable(u + "version.json")) {
                        hit = u;
                        break;
                    }
                }
                final String target = hit != null ? hit : "file:///android_asset/www/index.html";
                loadedRemote = hit != null;
                runOnUiThread(new Runnable() {
                    public void run() {
                        web.loadUrl(target);
                    }
                });
            }
        }).start();
    }

    private static boolean reachable(String u) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setConnectTimeout(1500);
            c.setReadTimeout(1500);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            c.disconnect();
            return code == 200;
        } catch (Exception e) {
            return false;
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    private void js(String code, ValueCallback<String> cb) {
        web.evaluateJavascript(code, cb);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        String k = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: k = "playpause"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: k = "play"; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: k = "pause"; break;
            case KeyEvent.KEYCODE_MEDIA_STOP: k = "stop"; break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: k = "ff"; break;
            case KeyEvent.KEYCODE_MEDIA_REWIND: k = "rw"; break;
            case KeyEvent.KEYCODE_BACK:
                if (e.getAction() == KeyEvent.ACTION_UP) {
                    js("window.bassfinBack ? String(window.bassfinBack()) : 'false'", new ValueCallback<String>() {
                        public void onReceiveValue(String v) {
                            if (v == null || v.contains("false")) finish();
                        }
                    });
                }
                return true;
        }
        if (k != null) {
            if (e.getAction() == KeyEvent.ACTION_DOWN) js("window.bassfinKey && window.bassfinKey('" + k + "')", null);
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // pause any playing video so it doesn't keep going behind the home screen
        js("(function(){var v=document.querySelectorAll('video');for(var i=0;i<v.length;i++)v[i].pause();})()", null);
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        hideSystemUi();
        if (pendingInstall && (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls())) {
            pendingInstall = false;
            openInstaller();
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    class Native {
        // The page asks who plays the opening: -2 = the page itself, -1 = the shell, still flying (it calls
        // carpSplash.land() when the logo and name are in place), 0 or more = the shell, done that many ms ago
        @JavascriptInterface
        public int opening() {
            if (openingSize == null) return -2;
            OpeningShow o = opening;
            if (o != null) return o.sinceLand();
            runOnUiThread(new Runnable() {
                public void run() {
                    startOpening(); // the page was reloaded (an update)
                }
            });
            return -1;
        }

        // the first screen is ready: fade out, then call carpSplash.gone()
        @JavascriptInterface
        public void leaveOpening() {
            OpeningShow o = opening;
            if (o != null) o.leave();
        }

        @JavascriptInterface
        public void keepScreenOn(final boolean on) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void exit() {
            runOnUiThread(new Runnable() {
                public void run() {
                    finish();
                }
            });
        }

        @JavascriptInterface
        public String version() {
            return VERSION;
        }

        @JavascriptInterface
        public int versionCode() {
            return VERSION_CODE;
        }

        // "owner/repo" on GitHub to check for newer APKs, or "" (updates come from the hosted app instead)
        @JavascriptInterface
        public String updateRepo() {
            return getResources().getString(R.string.update_repo);
        }

        // download a newer CarpFin APK and open the system installer (same signing key = in-place update)
        @JavascriptInterface
        public void installUpdate(final String url) {
            new Thread(new Runnable() {
                public void run() {
                    try {
                        java.io.File dir = new java.io.File(getCacheDir(), "update");
                        dir.mkdirs();
                        java.io.File f = new java.io.File(dir, "update.apk");
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(8000);
                        c.setReadTimeout(30000);
                        c.setInstanceFollowRedirects(true);
                        if (c.getResponseCode() != 200) throw new java.io.IOException("HTTP " + c.getResponseCode());
                        java.io.InputStream in = c.getInputStream();
                        java.io.FileOutputStream out = new java.io.FileOutputStream(f);
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        out.close();
                        in.close();
                        c.disconnect();
                        runOnUiThread(new Runnable() {
                            public void run() {
                                openInstaller();
                            }
                        });
                    } catch (final Exception e) {
                        runOnUiThread(new Runnable() {
                            public void run() {
                                js("window.bassfinUpdateFailed && window.bassfinUpdateFailed()", null);
                            }
                        });
                    }
                }
            }).start();
        }

        // HTTP for services that don't allow cross-origin calls (Seerr). Answers with
        // window.bassfinHttpDone(id, status, setCookie, body). http(s) only.
        @JavascriptInterface
        public void http(final String id, final String method, final String url, final String headersJson, final String body) {
            new Thread(new Runnable() {
                public void run() {
                    int status = 0;
                    String text = "", cookie = "";
                    try {
                        if (!url.startsWith("http://") && !url.startsWith("https://")) throw new java.io.IOException("bad url");
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(8000);
                        c.setReadTimeout(20000);
                        c.setRequestMethod(method);
                        c.setInstanceFollowRedirects(true);
                        if (headersJson != null && headersJson.length() > 0) {
                            org.json.JSONObject hs = new org.json.JSONObject(headersJson);
                            java.util.Iterator<String> it = hs.keys();
                            while (it.hasNext()) {
                                String k = it.next();
                                c.setRequestProperty(k, hs.getString(k));
                            }
                        }
                        if (body != null && body.length() > 0) {
                            c.setDoOutput(true);
                            byte[] b = body.getBytes("UTF-8");
                            c.getOutputStream().write(b);
                            c.getOutputStream().close();
                        }
                        status = c.getResponseCode();
                        java.util.List<String> sc = c.getHeaderFields().get("Set-Cookie");
                        if (sc != null) {
                            StringBuilder cb = new StringBuilder();
                            for (String v : sc) {
                                if (cb.length() > 0) cb.append("; ");
                                cb.append(v.split(";", 2)[0]);
                            }
                            cookie = cb.toString();
                        }
                        java.io.InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                        if (in != null) {
                            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                            in.close();
                            text = out.toString("UTF-8");
                        }
                        c.disconnect();
                    } catch (Exception e) {
                        status = 0;
                    }
                    final String call = "window.bassfinHttpDone && window.bassfinHttpDone(" + org.json.JSONObject.quote(id) + "," + status + ","
                        + org.json.JSONObject.quote(cookie) + "," + org.json.JSONObject.quote(text) + ")";
                    runOnUiThread(new Runnable() {
                        public void run() {
                            js(call, null);
                        }
                    });
                }
            }).start();
        }

        // true when the TV panel can show HDR10 (so the server can send HDR video as-is)
        @JavascriptInterface
        public boolean hdr() {
            try {
                if (Build.VERSION.SDK_INT < 24) return false;
                android.view.Display d = getWindowManager().getDefaultDisplay();
                android.view.Display.HdrCapabilities c = d.getHdrCapabilities();
                if (c == null) return false;
                for (int t : c.getSupportedHdrTypes()) if (t == android.view.Display.HdrCapabilities.HDR_TYPE_HDR10) return true;
            } catch (Exception e) {}
            return false;
        }
    }

    private void openInstaller() {
        android.net.Uri uri = android.net.Uri.parse("content://" + getPackageName() + ".apk/update.apk");
        android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        // first time only: Android asks to allow installs from CarpFin; send the user there
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            pendingInstall = true;
            startActivity(new android.content.Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                android.net.Uri.parse("package:" + getPackageName())));
            return;
        }
        startActivity(i);
    }

    private boolean pendingInstall;
}
