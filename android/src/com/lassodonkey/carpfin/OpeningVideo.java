package com.lassodonkey.carpfin;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Display;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;

/**
 * The opening on a 4K TV: a 3840x2160, 60 frames a second film of it (assets/opening.mp4, made by
 * tools/opening-video/render.mjs). TVs draw apps at 1080p and stretch them; video has its own way to the panel,
 * the one they all show in real 4K. It ends on a still logo and holds that until leave().
 *
 * onFail: this TV won't play it, nothing was shown; use Opening instead.
 */
class OpeningVideo extends FrameLayout implements OpeningShow, SurfaceHolder.Callback, MediaPlayer.OnPreparedListener, MediaPlayer.OnInfoListener, MediaPlayer.OnErrorListener {
    interface Listener extends Opening.Listener {
        void onFail();
    }

    private static final String FILM = "opening.mp4", TAG = "CarpOpening";
    private static final int START_WITHIN = 2500; // ms

    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final View cover; // page colour, over the film until it runs and again when leaving
    private MediaPlayer player;
    private boolean started, over;
    private volatile long landedAt;

    /** A 4K panel, the film in this APK, and a hardware decoder that is fast enough. */
    static boolean works(Context c) {
        try {
            if (Opening.size(c) == null) return false;
            Display d = ((WindowManager) c.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay();
            if (d.getMode().getPhysicalWidth() < 3840) return false;
            c.getAssets().openFd(FILM).close();
            for (MediaCodecInfo i : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
                String n = i.getName().toLowerCase(java.util.Locale.ROOT);
                if (i.isEncoder() || n.startsWith("omx.google.") || n.startsWith("c2.android.") || n.contains(".secure")) continue;
                for (String t : i.getSupportedTypes()) {
                    if (t.equalsIgnoreCase("video/hevc") && i.getCapabilitiesForType(t).getVideoCapabilities().areSizeAndRateSupported(3840, 2160, 60)) return true;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "no film", e);
        }
        return false;
    }

    OpeningVideo(Context c, Listener l) {
        super(c);
        listener = l;
        SurfaceView film = new SurfaceView(c); // behind the window, which gets a hole there: same as video in the WebView
        film.setFocusable(false);
        film.getHolder().addCallback(this);
        addView(film);
        cover = new View(c);
        cover.setBackgroundColor(Opening.BG);
        addView(cover);
        main.postDelayed(new Runnable() {
            public void run() {
                if (!started) fail("too slow to start");
            }
        }, START_WITHIN);
    }

    @Override
    public void surfaceCreated(SurfaceHolder h) {
        if (over || player != null) return;
        try {
            player = new MediaPlayer();
            AssetFileDescriptor f = getContext().getAssets().openFd(FILM);
            player.setDataSource(f.getFileDescriptor(), f.getStartOffset(), f.getLength());
            f.close();
            player.setDisplay(h);
            player.setOnPreparedListener(this);
            player.setOnInfoListener(this);
            player.setOnErrorListener(this);
            player.prepareAsync();
        } catch (Exception e) {
            fail(e.toString());
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder h, int format, int w, int hh) {}

    @Override
    public void surfaceDestroyed(SurfaceHolder h) {
        end(); // left the app: no opening when coming back
    }

    @Override
    public void onPrepared(MediaPlayer p) {
        if (!over) p.start();
    }

    @Override
    public boolean onInfo(MediaPlayer p, int what, int extra) {
        if (what != MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START || started || over) return false;
        started = true;
        cover.setAlpha(0);
        if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, "film " + p.getVideoWidth() + "x" + p.getVideoHeight() + " running");
        main.postDelayed(new Runnable() {
            public void run() {
                land();
            }
        }, (long) (Opening.NAMED * 1000));
        main.postDelayed(new Runnable() {
            public void run() {
                leave(); // never cover an app that forgot to say it is ready
            }
        }, (long) ((Opening.NAMED + Opening.MAX_WAIT) * 1000));
        return true;
    }

    @Override
    public boolean onError(MediaPlayer p, int what, int extra) {
        if (started) leave();
        else fail("error " + what + " " + extra);
        return true;
    }

    private void land() {
        if (landedAt != 0) return;
        landedAt = SystemClock.uptimeMillis();
        listener.onLand();
    }

    @Override
    public int sinceLand() {
        long at = landedAt;
        return at == 0 ? -1 : (int) (SystemClock.uptimeMillis() - at);
    }

    private boolean leaving;

    /** Any thread. */
    @Override
    public void leave() {
        main.post(new Runnable() {
            public void run() {
                if (leaving || over) return;
                leaving = true;
                cover.animate().alpha(1).setDuration(400).withEndAction(new Runnable() {
                    public void run() {
                        end();
                    }
                });
            }
        });
    }

    private void close() {
        over = true;
        main.removeCallbacksAndMessages(null);
        if (player != null) {
            player.setOnErrorListener(null);
            player.release();
            player = null;
        }
    }

    private void fail(String why) {
        if (over) return;
        Log.w(TAG, "film: " + why);
        close();
        // not from inside a surface callback
        main.post(new Runnable() {
            public void run() {
                listener.onFail();
            }
        });
    }

    private void end() {
        if (over) return;
        close();
        land();
        main.post(new Runnable() {
            public void run() {
                listener.onDone();
            }
        });
    }
}
