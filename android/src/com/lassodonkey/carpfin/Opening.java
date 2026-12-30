package com.lassodonkey.carpfin;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES20;
import android.opengl.GLUtils;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Choreographer;
import android.view.Display;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.WindowManager;
import android.view.animation.PathInterpolator;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Random;

/**
 * The hyperspace opening, drawn by the TV app itself with OpenGL on its own thread: the web version (web/src/warp.js)
 * draws its stars at 1280 wide and stutters while the web app starts up.
 * Same story, timing and numbers as warp.js + the splash styles: change them together.
 *
 * The picture has the app's own size (1080p on nearly every TV, also 4K ones), 8 bits a colour, and is opaque: exactly
 * what every other app gives the TV. On a 4K TV the 4K film of it plays instead (OpeningVideo). Don't make this one 4K: a Hisense Fire TV took a 3840x2160 layer, reported
 * it as shown, had it in screenshots, and the screen stayed black.
 *
 * It fades to the page colour, then the page (still showing just that colour) fades the app in.
 *
 * onLand: the logo and the name are in place, the app may build its first screen. leave(): fade out.
 * onDone: finished, remove the view.
 */
class Opening extends SurfaceView implements OpeningShow, SurfaceHolder.Callback, Choreographer.FrameCallback {
    interface Listener {
        void onLand();
        void onDone();
    }

    private static final String TAG = "CarpOpening";
    private static final float CHARGE = 0.65f, JUMP = 1.05f, EXIT = 2.2f, LAND = 2.75f;
    static final float NAMED = LAND + 0.7f; // the name is out: heavy work can't spoil anything now
    static final float MAX_WAIT = 25; // seconds after landing: never cover an app that forgot to say it is ready
    static final int BG = 0xff0b0b0c;
    private static final float MID = 0.67f, BIG = 3.4f;
    private static final int STARS = 420;

    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object lock = new Object(); // held while drawing: the surface must not go away mid-frame
    private final int W, H;
    private final float rem;
    private HandlerThread thread;
    private Handler draw;
    private Surface surface;
    private boolean over; // guarded by lock
    private volatile long landedAt;
    private volatile boolean leaving;

    /** The size to draw at, or null when the web version has to do it (old Android, no animations, a phone). */
    static int[] size(Context c) {
        if (Build.VERSION.SDK_INT < 24) return null; // the logo's gradient
        if (android.provider.Settings.Global.getFloat(c.getContentResolver(), android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1) == 0) return null;
        Display d = ((WindowManager) c.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay();
        DisplayMetrics m = new DisplayMetrics();
        d.getRealMetrics(m);
        if (m.widthPixels < m.heightPixels) return null;
        // a TV that does run its apps in 4K: 1080p there too, it is the size that always shows
        float k = Math.min(1, 1920f / m.widthPixels);
        return new int[] { Math.round(m.widthPixels * k), Math.round(m.heightPixels * k) };
    }

    Opening(Context c, int[] size, Listener l) {
        super(c);
        listener = l;
        W = size[0];
        H = size[1];
        rem = Math.min(W / 120f, H / 67.5f);
        setZOrderOnTop(true);
        setFocusable(false);
        getHolder().setFormat(PixelFormat.RGBX_8888);
        getHolder().setFixedSize(W, H);
        getHolder().addCallback(this);
    }

    @Override
    public int sinceLand() {
        long at = landedAt;
        return at == 0 ? -1 : (int) (SystemClock.uptimeMillis() - at);
    }

    @Override
    public void leave() {
        leaving = true;
    }

    /* ---- surface ---- */

    @Override
    public void surfaceCreated(SurfaceHolder h) {}

    @Override
    public void surfaceChanged(SurfaceHolder h, int format, int w, int hh) {
        if (w != W || hh != H) return; // the first one can still have the view's size
        synchronized (lock) {
            if (thread != null || over) return;
            surface = h.getSurface();
            thread = new HandlerThread("opening", android.os.Process.THREAD_PRIORITY_DISPLAY);
            thread.start();
            draw = new Handler(thread.getLooper());
        }
        draw.post(new Runnable() {
            public void run() {
                try {
                    synchronized (lock) {
                        if (over) return;
                        openGl();
                        prepare();
                    }
                    Choreographer.getInstance().postFrameCallback(Opening.this);
                } catch (Throwable e) {
                    Log.w(TAG, "skipped", e);
                    end();
                }
            }
        });
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder h) {
        end(); // left the app: no opening when coming back
        try {
            if (thread != null) thread.join(500); // the surface must stay until OpenGL has let go of it
        } catch (InterruptedException e) {}
    }

    private void end() {
        synchronized (lock) {
            if (over) return;
            over = true;
            surface = null;
            if (thread != null) {
                draw.post(new Runnable() {
                    public void run() {
                        closeGl();
                    }
                });
                thread.quitSafely();
            }
        }
        landed();
        main.post(new Runnable() {
            public void run() {
                listener.onDone();
            }
        });
        if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, W + "x" + H + " frames " + frames + " slow " + slow + " lite " + lite + " stats" + stats);
    }

    private void landed() {
        if (landedAt != 0) return;
        landedAt = SystemClock.uptimeMillis();
        main.post(new Runnable() {
            public void run() {
                listener.onLand();
            }
        });
    }

    /* ---- OpenGL ---- */

    private EGLDisplay dpy = EGL14.EGL_NO_DISPLAY;
    private EGLContext ctx = EGL14.EGL_NO_CONTEXT;
    private EGLSurface out = EGL14.EGL_NO_SURFACE;

    private void openGl() {
        dpy = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
        int[] v = new int[2];
        EGL14.eglInitialize(dpy, v, 0, v, 1);
        // exactly 8 bits a colour, like every other app layer. "At least 8" puts 10-bit first in the list, and a TV can
        // take a 10-bit app layer without complaint and still show black
        EGLConfig[] all = new EGLConfig[128];
        int[] want = { EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT, EGL14.EGL_RENDERABLE_TYPE, 0x40 /* ES3 */, EGL14.EGL_NONE };
        EGL14.eglChooseConfig(dpy, want, 0, all, 0, all.length, v, 0);
        EGLConfig cfg = null;
        for (int i = 0; i < v[0] && cfg == null; i++) {
            if (bits(all[i], EGL14.EGL_RED_SIZE) == 8 && bits(all[i], EGL14.EGL_ALPHA_SIZE) == 8 && bits(all[i], EGL14.EGL_SAMPLES) == 0) cfg = all[i];
        }
        if (cfg == null) throw new IllegalStateException("no config");
        ctx = EGL14.eglCreateContext(dpy, cfg, EGL14.EGL_NO_CONTEXT, new int[] { EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE }, 0);
        out = EGL14.eglCreateWindowSurface(dpy, cfg, surface, new int[] { EGL14.EGL_NONE }, 0);
        if (!EGL14.eglMakeCurrent(dpy, out, out, ctx)) throw new IllegalStateException("egl " + EGL14.eglGetError());
        String head = "uniform vec2 size;void main_(vec2 p){gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}";
        // a: x, y, u, v
        picture = program(head + "attribute vec4 a;varying vec2 uv;void main(){uv=a.zw;main_(a.xy);}",
            "precision mediump float;uniform sampler2D tex;uniform float alpha;varying vec2 uv;void main(){gl_FragColor=texture2D(tex,uv,-.5)*alpha;}");
        // round-ended lines with soft edges. a: x, y, along, across;  b: length, half width;  c: colour x alpha
        streak = program(head + "attribute vec4 a;attribute vec2 b;attribute vec4 c;varying vec4 q;varying vec4 col;void main(){q=vec4(a.zw,b);col=c;main_(a.xy);}",
            "precision highp float;varying vec4 q;varying vec4 col;void main(){float x=max(max(-q.x,q.x-q.z),0.);gl_FragColor=col*clamp(q.w+.5-length(vec2(x,q.y)),0.,1.);}");
        GLES20.glViewport(0, 0, W, H);
        GLES20.glEnable(GLES20.GL_BLEND);
        GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA);
        GLES20.glClearColor(11 / 255f, 11 / 255f, 12 / 255f, 1);
    }

    private int bits(EGLConfig c, int what) {
        int[] v = new int[1];
        EGL14.eglGetConfigAttrib(dpy, c, what, v, 0);
        return v[0];
    }

    private void closeGl() {
        if (dpy == EGL14.EGL_NO_DISPLAY) return;
        EGL14.eglMakeCurrent(dpy, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
        if (out != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(dpy, out);
        if (ctx != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(dpy, ctx); // frees the textures too
        EGL14.eglReleaseThread(); // no eglTerminate: the WebView uses the same display
        dpy = EGL14.EGL_NO_DISPLAY;
    }

    private int program(String vs, String fs) {
        int p = GLES20.glCreateProgram();
        int[] ok = new int[1];
        for (int i = 0; i < 2; i++) {
            int s = GLES20.glCreateShader(i == 0 ? GLES20.GL_VERTEX_SHADER : GLES20.GL_FRAGMENT_SHADER);
            GLES20.glShaderSource(s, i == 0 ? vs : fs);
            GLES20.glCompileShader(s);
            GLES20.glAttachShader(p, s);
        }
        GLES20.glBindAttribLocation(p, 0, "a");
        GLES20.glBindAttribLocation(p, 1, "b");
        GLES20.glBindAttribLocation(p, 2, "c");
        GLES20.glLinkProgram(p);
        GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException("shader " + GLES20.glGetProgramInfoLog(p));
        GLES20.glUseProgram(p);
        GLES20.glUniform2f(GLES20.glGetUniformLocation(p, "size"), W, H);
        return p;
    }

    private static class Pic {
        int id, w, h;
    }

    private Pic upload(Bitmap b, boolean mips) {
        Pic p = new Pic();
        int[] id = new int[1];
        GLES20.glGenTextures(1, id, 0);
        p.id = id[0];
        p.w = b.getWidth();
        p.h = b.getHeight();
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, p.id);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, mips ? GLES20.GL_LINEAR_MIPMAP_LINEAR : GLES20.GL_LINEAR);
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, b, 0);
        if (mips) GLES20.glGenerateMipmap(GLES20.GL_TEXTURE_2D);
        b.recycle();
        return p;
    }

    private static FloatBuffer floats(int n) {
        return ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
    }

    private void usePicture(Pic p, float alpha) {
        GLES20.glUseProgram(picture);
        GLES20.glUniform1f(GLES20.glGetUniformLocation(picture, "alpha"), alpha);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, p.id);
        GLES20.glEnableVertexAttribArray(0);
        GLES20.glDisableVertexAttribArray(1);
        GLES20.glDisableVertexAttribArray(2);
    }

    private final FloatBuffer quad = floats(16);

    private void picture(Pic p, float x, float y, float w, float h, float alpha) {
        if (alpha <= 0) return;
        usePicture(p, alpha);
        quad.clear();
        quad.put(new float[] { x, y, 0, 0, x + w, y, 1, 0, x, y + h, 0, 1, x + w, y + h, 1, 1 }).position(0);
        GLES20.glVertexAttribPointer(0, 4, GLES20.GL_FLOAT, false, 16, quad);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
    }

    /* ---- pictures, made once ---- */

    private static final float[][] COLORS = { { 1, 1, 1 }, { 0xf4 / 255f, 0xe6 / 255f, 0xd4 / 255f }, { 1, 0x6a / 255f, 0x4d / 255f } };
    private static final float[] WIDTHS = { 1.2f, 1.9f, 2.9f };
    private static final float[] ALPHAS = { 0.35f, 0.65f, 0.95f };
    private final float[] sx = new float[STARS], sy = new float[STARS], sz = new float[STARS];
    private final float[] line = new float[STARS * 60];
    private final FloatBuffer lineBuf = floats(line.length);
    private int picture, streak;
    private Pic sprite, logo, glow, carp, fin;
    private float big, small, homeX, homeY, carpX, finX, wordY;

    private Bitmap koi(int size, float turn) {
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        c.rotate(turn, size / 2f, size / 2f);
        Drawable d = getContext().getDrawable(R.drawable.koi).mutate();
        d.setBounds(0, 0, size, size);
        // the fins are slightly see-through: back them with the page colour so streaks don't show through the fish
        for (int i = 0; i < 3; i++) d.draw(c);
        c.drawColor(BG, PorterDuff.Mode.SRC_IN);
        d.draw(c);
        return b;
    }

    private Pic word(Paint p, String s, int color, float pad) {
        Paint.FontMetrics fm = p.getFontMetrics();
        Bitmap b = Bitmap.createBitmap((int) Math.ceil(p.measureText(s) + 2 * pad), (int) Math.ceil(fm.descent - fm.ascent + 2 * pad), Bitmap.Config.ARGB_8888);
        p.setColor(color);
        new Canvas(b).drawText(s, pad, pad - fm.ascent, p);
        return upload(b, false);
    }

    private void prepare() {
        Random r = new Random();
        for (int i = 0; i < STARS; i++) {
            double a = r.nextDouble() * Math.PI * 2;
            double d = 0.1 + Math.sqrt(r.nextDouble()) * 1.15;
            sx[i] = (float) (Math.cos(a) * d);
            sy[i] = (float) (Math.sin(a) * d);
            sz[i] = 0.08f + r.nextFloat();
        }
        // soft light at the far end of the tunnel
        int[] px = new int[256 * 256];
        for (int i = 0; i < px.length; i++) {
            double d = Math.hypot(i % 256 - 127.5, i / 256 - 127.5) / 127.5;
            px[i] = Color.argb((int) Math.round(255 * Math.pow(Math.max(0, 1 - d), 3.2)), 255, 248, 240);
        }
        glow = upload(Bitmap.createBitmap(px, 256, 256, Bitmap.Config.ARGB_8888), false);

        small = 11.5f * rem;
        big = small * BIG;
        sprite = upload(koi(Math.round(big * 1.2f), -62), true); // nose up; 1.2: it is stretched a little in the jump
        logo = upload(koi(Math.round(small), 0), false);

        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        p.setTypeface(Typeface.createFromAsset(getContext().getAssets(), "wordmark.ttf"));
        p.setTextSize(7 * rem);
        p.setLetterSpacing(-0.03f);
        float pad = rem;
        float w1 = p.measureText("Carp");
        float x0 = (W - 13.1f * rem - w1 - p.measureText("Fin")) / 2;
        homeX = Math.round(x0) + logo.w / 2f; // whole pixels: at rest every pixel of the logo is a pixel of the panel
        homeY = Math.round(H / 2f - logo.h / 2f) + logo.h / 2f;
        carpX = Math.round(x0 + 13.1f * rem - pad);
        finX = Math.round(x0 + 13.1f * rem + w1 - pad);
        carp = word(p, "Carp", 0xffffffff, pad);
        fin = word(p, "Fin", 0xffec4a2e, pad);
        wordY = Math.round(H / 2f - carp.h / 2f);
        if (GLES20.glGetError() != 0) throw new IllegalStateException("gl");
    }

    /* ---- the story ---- */

    private float t, leaveT = -1, phase;
    private long last;
    private int frames, slow;
    private boolean lite; // a slow device draws half the stars
    private final StringBuilder stats = new StringBuilder();

    @Override
    public void doFrame(long now) {
        boolean finished = false;
        synchronized (lock) {
            if (over) return;
            float real = last == 0 ? 0 : (now - last) / 1e9f;
            float dt = Math.min(0.05f, real); // a hitch slows the story, never skips the jump
            last = now;
            t += dt;
            if (dt > 0) {
                frames++;
                if (real > 0.036f) slow++;
                if (frames > 12 && slow > frames * 0.4f) lite = true;
                if (real > 0.02f && Log.isLoggable(TAG, Log.DEBUG)) stats.append(' ').append(Math.round(t * 100) / 100f).append(':').append(Math.round(real * 1000));
            }
            if (leaveT < 0 && t >= NAMED && (leaving || t > LAND + MAX_WAIT)) leaveT = t;
            if (leaveT >= 0 && t > leaveT + 0.5f) finished = true;
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
            if (!finished) paint(dt);
            if (!EGL14.eglSwapBuffers(dpy, out)) finished = true;
        }
        if (t >= NAMED) landed();
        if (finished) end();
        else Choreographer.getInstance().postFrameCallback(this);
    }

    private static float at(float t, float a, float b) {
        float v = (t - a) / (b - a);
        return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    private static float mix(float a, float b, float k) {
        return a + (b - a) * k;
    }

    private static float out3(float k) {
        return 1 - (1 - k) * (1 - k) * (1 - k);
    }

    private static float inOut(float k) {
        return k < 0.5f ? 4 * k * k * k : 1 - (float) Math.pow(2 - 2 * k, 3) / 2;
    }

    private static final PathInterpolator EASE = new PathInterpolator(0.25f, 0.1f, 0.25f, 1);
    private static final PathInterpolator RISE = new PathInterpolator(0.2f, 0.8f, 0.2f, 1);
    private static final PathInterpolator ZOOM = new PathInterpolator(0.55f, 0, 0.1f, 1);

    private void paint(float dt) {
        // leaving: the logo comes a little closer while everything fades to the page colour
        float show = leaveT < 0 ? 1 : 1 - EASE.getInterpolation(at(t, leaveT, leaveT + 0.45f));
        paintStars(dt, show * mix(1, 0.45f, EASE.getInterpolation(at(t, LAND, LAND + 0.8f))));
        if (t < LAND) {
            paintKoi(dt);
            return;
        }
        float z = leaveT < 0 ? 1 : mix(1, 1.12f, ZOOM.getInterpolation(at(t, leaveT, leaveT + 0.65f)));
        part(logo, homeX - logo.w / 2f, homeY - logo.h / 2f, z, show);
        float a = RISE.getInterpolation(at(t, LAND, LAND + 0.55f)), b = RISE.getInterpolation(at(t, LAND + 0.12f, LAND + 0.67f));
        part(carp, carpX - 1.6f * rem * (1 - a), wordY, z, show * a);
        part(fin, finX - 1.6f * rem * (1 - b), wordY, z, show * b);
    }

    private void part(Pic p, float x, float y, float z, float alpha) {
        picture(p, W / 2f + (x - W / 2f) * z, H / 2f + (y - H / 2f) * z, p.w * z, p.h * z, alpha);
    }

    private static float speedAt(float t) {
        if (t < JUMP) return mix(0.16f, 0.02f, inOut(at(t, CHARGE - 0.2f, JUMP)));
        if (t < EXIT) {
            float k = at(t, JUMP, JUMP + 0.3f);
            return mix(0.02f, 3, k * k);
        }
        return mix(3, 0.03f, out3(at(t, EXIT, EXIT + 0.32f)));
    }

    private void paintStars(float dt, float alpha) {
        float v = speedAt(t);
        float len = v * v * 0.045f + v * 0.05f;
        float cx = W / 2f, cy = H * 0.42f, f = W * 0.34f, px = W / 1280f;
        alpha *= at(t, 0, 0.5f);
        int n = 0;
        for (int i = 0; i < STARS; i++) {
            if (!lite || i % 2 == 0) {
                float z = sz[i], z2 = z + len;
                float x1 = cx + sx[i] / z * f, y1 = cy + sy[i] / z * f;
                float x2 = cx + sx[i] / z2 * f, y2 = cy + sy[i] / z2 * f;
                if (Math.abs(x1 - x2) + Math.abs(y1 - y2) < 0.5f * px) x2 = x1 + 0.5f * px; // a still star is a dot
                boolean seen = Math.max(x1, x2) > -20 && Math.min(x1, x2) < W + 20 && Math.max(y1, y2) > -20 && Math.min(y1, y2) < H + 20;
                if (seen) {
                    int k = i % 9 == 0 ? 2 : i % 3 == 0 ? 1 : 0;
                    int b = z > 0.7f ? 0 : z > 0.35f ? 1 : 2;
                    float dx = x1 - x2, dy = y1 - y2, l = (float) Math.sqrt(dx * dx + dy * dy);
                    dx /= l;
                    dy /= l;
                    float hw = px * WIDTHS[b] / 2, e = hw + 1, al = alpha * ALPHAS[b];
                    // two triangles around the line, from its far end
                    for (int j = 0; j < 6; j++) {
                        float u = j == 0 || j == 1 || j == 3 ? -e : l + e, w = j == 0 || j == 2 || j == 4 ? -e : e;
                        line[n++] = x2 + dx * u - dy * w;
                        line[n++] = y2 + dy * u + dx * w;
                        line[n++] = u;
                        line[n++] = w;
                        line[n++] = l;
                        line[n++] = hw;
                        line[n++] = COLORS[k][0] * al;
                        line[n++] = COLORS[k][1] * al;
                        line[n++] = COLORS[k][2] * al;
                        line[n++] = al;
                    }
                }
            }
            sz[i] -= v * dt;
            if (sz[i] < 0.07f) sz[i] += 1;
        }
        if (n > 0) {
            GLES20.glUseProgram(streak);
            lineBuf.clear();
            lineBuf.put(line, 0, n);
            for (int i = 0; i < 3; i++) {
                GLES20.glEnableVertexAttribArray(i);
                lineBuf.position(i == 0 ? 0 : i == 1 ? 4 : 6);
                GLES20.glVertexAttribPointer(i, i == 1 ? 2 : 4, GLES20.GL_FLOAT, false, 40, lineBuf);
            }
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, n / 10);
        }
        // the light opens at the jump and again, briefly, on the way out
        float tunnel = at(t, JUMP, JUMP + 0.25f) * (1 - at(t, EXIT, EXIT + 0.3f));
        float flash = at(t, EXIT - 0.1f, EXIT) * (1 - at(t, EXIT, EXIT + 0.4f));
        float r = Math.min(H, W * 1.2f) * (tunnel * 0.6f + flash * 1.6f) / 2;
        if (r > 1) picture(glow, cx - r, cy - r, 2 * r, 2 * r, Math.min(1, tunnel * 0.8f + flash * 0.3f));
    }

    /* the mark, nose up, on a mesh that bends (swimming) and recedes (perspective) */
    private static final int COLS = 6, ROWS = 48;
    private final float[] mesh = new float[COLS * ROWS * 24];
    private final FloatBuffer meshBuf = floats(mesh.length);
    private final float[] row = new float[4 * (COLS + 1)], next = new float[4 * (COLS + 1)];

    private void row(float[] r, int j, float tilt, float amp) {
        float u = big / 100, s = 50 - 100f * j / ROWS;
        float p = 130 / (130 + s * (float) Math.sin(tilt));
        float wave = amp * (float) (Math.pow((50 - s) / 100, 1.5) * Math.sin(phase + s * 0.055)) * p * u;
        for (int i = 0; i <= COLS; i++) {
            r[i * 4] = wave + (100f * i / COLS - 50) * p * u;
            r[i * 4 + 1] = -s * (float) Math.cos(tilt) * p * u;
            r[i * 4 + 2] = (float) i / COLS;
            r[i * 4 + 3] = (float) j / ROWS;
        }
    }

    private void paintKoi(float dt) {
        float warp = at(t, JUMP, JUMP + 0.2f) * (1 - at(t, EXIT, EXIT + 0.3f));
        phase += dt * Math.PI * 2 * (1.4f - 0.6f * warp);
        float enter = out3(at(t, 0, CHARGE));
        float charge = inOut(at(t, CHARGE, JUMP));
        float surge = out3(at(t, JUMP, JUMP + 0.6f));
        float settle = inOut(at(t, JUMP + 0.4f, EXIT));
        float y = mix(1.35f, MID + 0.01f, enter) + 0.05f * charge - 0.09f * surge + 0.02f * settle;
        float scale = 0.92f + 0.12f * charge - 0.2f * surge + 0.06f * settle;
        float x = 0.5f + 0.006f * (float) Math.sin(t * 2) * warp; // it glides; the stars carry the speed
        float turn = 2 * (float) Math.sin(t * 2 + 1) * warp;
        float stretch = 1 + 0.18f * inOut(at(t, JUMP, JUMP + 0.25f)) * (1 - inOut(at(t, JUMP + 0.25f, JUMP + 0.8f)));
        // out of hyperspace: bank round, flatten to face us, settle where the logo is
        float e = inOut(at(t, EXIT, LAND));
        x = mix(x * W, homeX, e);
        y = mix(y * H, homeY, e) - (float) Math.sin(e * Math.PI) * H * 0.05f;
        turn = mix(turn, 62, e);
        scale = mix(scale, small / big, e);
        float tilt = mix((float) Math.toRadians(56), 0, e), amp = mix(11 - 4 * warp, 0, e);
        double rad = Math.toRadians(turn);
        float ca = (float) Math.cos(rad), sa = (float) Math.sin(rad);
        int n = 0;
        for (int j = 0; j <= ROWS; j++) {
            System.arraycopy(next, 0, row, 0, row.length);
            row(next, j, tilt, amp);
            for (int i = 0; i <= COLS; i++) {
                float px = next[i * 4] * scale, py = next[i * 4 + 1] * scale * stretch;
                next[i * 4] = x + px * ca - py * sa;
                next[i * 4 + 1] = y + px * sa + py * ca;
            }
            if (j == 0) continue;
            for (int i = 0; i < COLS; i++) {
                System.arraycopy(row, i * 4, mesh, n, 8);
                System.arraycopy(next, i * 4, mesh, n + 8, 4);
                System.arraycopy(row, i * 4 + 4, mesh, n + 12, 4);
                System.arraycopy(next, i * 4, mesh, n + 16, 8);
                n += 24;
            }
        }
        usePicture(sprite, at(t, 0, 0.25f));
        meshBuf.clear();
        meshBuf.put(mesh, 0, n).position(0);
        GLES20.glVertexAttribPointer(0, 4, GLES20.GL_FLOAT, false, 16, meshBuf);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, n / 4);
    }
}
