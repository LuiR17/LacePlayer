package com.laceplayer.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Size;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.media.app.NotificationCompat.MediaStyle;

import java.io.File;
import java.util.ArrayList;
import java.util.Random;

public class LacePlaybackService extends Service {

    public static final String CHANNEL_ID = "lace_playback_channel";
    public static final int NOTIFICATION_ID = 4107;
    private static final int PIXELWAVE_ACCENT = 0xFF2EC4B6;
    private static final int PIXELWAVE_BG = 0xFF0F1418;
    private static final int PIXELWAVE_SURFACE = 0xFF161E24;

    public static final String ACTION_PLAY_TRACK = "com.laceplayer.app.ACTION_PLAY_TRACK";
    public static final String ACTION_PAUSE = "com.laceplayer.app.ACTION_PAUSE";
    public static final String ACTION_RESUME = "com.laceplayer.app.ACTION_RESUME";
    public static final String ACTION_TOGGLE = "com.laceplayer.app.ACTION_TOGGLE";
    public static final String ACTION_NEXT = "com.laceplayer.app.ACTION_NEXT";
    public static final String ACTION_PREV = "com.laceplayer.app.ACTION_PREV";
    public static final String ACTION_SEEK = "com.laceplayer.app.ACTION_SEEK";
    public static final String ACTION_SET_MODES = "com.laceplayer.app.ACTION_SET_MODES";
    public static final String ACTION_UPDATE_QUEUE = "com.laceplayer.app.ACTION_UPDATE_QUEUE";
    public static final String ACTION_CLOSE = "com.laceplayer.app.ACTION_CLOSE";
    public static final String ACTION_REPOST_NOTIFICATION = "com.laceplayer.app.ACTION_REPOST_NOTIFICATION";

    public static final String EXTRA_TRACK_ID = "trackId";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ALBUM = "album";
    public static final String EXTRA_URI = "uri";
    public static final String EXTRA_COVER_PATH = "coverPath";
    public static final String EXTRA_DURATION_MS = "durationMs";
    public static final String EXTRA_POSITION_MS = "positionMs";
    public static final String EXTRA_IS_PLAYING = "isPlaying";
    public static final String EXTRA_SHUFFLE = "shuffle";
    public static final String EXTRA_REPEAT = "repeat";
    public static final String EXTRA_QUEUE_IDS = "queueIds";
    public static final String EXTRA_QUEUE_TITLES = "queueTitles";
    public static final String EXTRA_QUEUE_ARTISTS = "queueArtists";
    public static final String EXTRA_QUEUE_ALBUMS = "queueAlbums";
    public static final String EXTRA_QUEUE_URIS = "queueUris";
    public static final String EXTRA_QUEUE_COVER_PATHS = "queueCoverPaths";
    public static final String EXTRA_QUEUE_DURATIONS = "queueDurations";
    public static final String EXTRA_CURRENT_INDEX = "currentIndex";

    public interface ServiceEventListener {
        void onPlaybackState(String trackId, boolean isPlaying, double positionSeconds, double durationSeconds);
        void onMediaAction(String action, @Nullable String trackId, @Nullable Double positionSeconds);
        void onPlaybackError(String message);
    }

    public static class PlaybackSnapshot {
        public final boolean active;
        public final String trackId;
        public final boolean isPlaying;
        public final double position;
        public final double duration;
        public final boolean shuffle;
        public final String repeat;
        public final ArrayList<String> queueIds;

        public PlaybackSnapshot(
                boolean active,
                String trackId,
                boolean isPlaying,
                double position,
                double duration,
                boolean shuffle,
                String repeat,
                ArrayList<String> queueIds
        ) {
            this.active = active;
            this.trackId = trackId;
            this.isPlaying = isPlaying;
            this.position = position;
            this.duration = duration;
            this.shuffle = shuffle;
            this.repeat = repeat;
            this.queueIds = queueIds;
        }
    }

    private static volatile ServiceEventListener eventListener;
    private static volatile LacePlaybackService activeInstance;

    public static void setEventListener(@Nullable ServiceEventListener listener) {
        eventListener = listener;
        LacePlaybackService instance = activeInstance;
        if (listener != null && instance != null && instance.isSessionActive) {
            instance.notifyListenerState();
        }
    }

    @Nullable
    public static PlaybackSnapshot getCurrentSnapshot() {
        LacePlaybackService instance = activeInstance;
        if (instance == null || !instance.isSessionActive) {
            return null;
        }
        long posMs = instance.lastKnownPositionMs;
        long durMs = instance.currentDurationMs;
        if (instance.mediaPlayer != null && instance.isPrepared) {
            try {
                posMs = instance.mediaPlayer.getCurrentPosition();
                durMs = Math.max(durMs, instance.mediaPlayer.getDuration());
            } catch (IllegalStateException ignored) {
                // Usar último valor conocido
            }
        }
        return new PlaybackSnapshot(
                true,
                instance.currentTrackId,
                instance.isPlaying,
                posMs / 1000.0,
                durMs / 1000.0,
                instance.shuffleMode,
                instance.repeatMode,
                new ArrayList<>(instance.queueIds)
        );
    }

    private MediaPlayer mediaPlayer;
    private MediaSessionCompat mediaSession;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private NotificationManager notificationManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private boolean isSessionActive = false;
    private boolean isPlaying = false;
    private boolean isPrepared = false;
    private String currentTrackId = "";
    private String currentTitle = "Lace Player";
    private String currentArtist = "";
    private String currentAlbum = "";
    private String currentUri = "";
    private String currentCoverPath = "";
    private Bitmap currentArtwork = null;
    private Bitmap fallbackArtwork = null;
    private long currentDurationMs = 0L;
    private long lastKnownPositionMs = 0L;
    private long lastMediaSessionSyncMs = 0L;
    private boolean shuffleMode = false;
    private String repeatMode = "off";
    private final Random random = new Random();

    private final ArrayList<String> queueIds = new ArrayList<>();
    private final ArrayList<String> queueTitles = new ArrayList<>();
    private final ArrayList<String> queueArtists = new ArrayList<>();
    private final ArrayList<String> queueAlbums = new ArrayList<>();
    private final ArrayList<String> queueUris = new ArrayList<>();
    private final ArrayList<String> queueCoverPaths = new ArrayList<>();
    private final ArrayList<Long> queueDurations = new ArrayList<>();
    private int currentQueueIndex = -1;

    private final Runnable progressRunnable = new Runnable() {
        @Override
        public void run() {
            if (isSessionActive && isPlaying && mediaPlayer != null && isPrepared) {
                try {
                    lastKnownPositionMs = mediaPlayer.getCurrentPosition();
                    currentDurationMs = Math.max(currentDurationMs, mediaPlayer.getDuration());
                } catch (IllegalStateException ignored) {
                    // Ignorar lectura durante transición de estado
                }
                long now = android.os.SystemClock.elapsedRealtime();
                if (now - lastMediaSessionSyncMs >= 1000L) {
                    lastMediaSessionSyncMs = now;
                    updateMediaSessionState();
                }
                notifyListenerState();
                mainHandler.postDelayed(this, 150L);
            }
        }
    };

    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                pausePlayback();
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pausePlayback();
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK && mediaPlayer != null) {
            try {
                mediaPlayer.setVolume(0.25f, 0.25f);
            } catch (IllegalStateException ignored) {
                // Ignorar
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN && mediaPlayer != null) {
            try {
                mediaPlayer.setVolume(1.0f, 1.0f);
            } catch (IllegalStateException ignored) {
                // Ignorar
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        fallbackArtwork = createRetroFallbackArtwork();
        createNotificationChannel();
        initMediaSession();
        ContextCompat.registerReceiver(
                this,
                noisyReceiver,
                new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        switch (action) {
            case ACTION_PLAY_TRACK:
                handlePlayTrackIntent(intent);
                break;
            case ACTION_PAUSE:
                pausePlayback();
                emitMediaAction("pause", currentTrackId, lastKnownPositionMs / 1000.0);
                break;
            case ACTION_RESUME:
                resumePlayback();
                emitMediaAction("play", currentTrackId, lastKnownPositionMs / 1000.0);
                break;
            case ACTION_TOGGLE:
                if (isPlaying) {
                    pausePlayback();
                    emitMediaAction("pause", currentTrackId, lastKnownPositionMs / 1000.0);
                } else {
                    resumePlayback();
                    emitMediaAction("play", currentTrackId, lastKnownPositionMs / 1000.0);
                }
                break;
            case ACTION_NEXT:
                handleSkip(1, false);
                break;
            case ACTION_PREV:
                handleSkip(-1, false);
                break;
            case ACTION_SEEK: {
                long posMs = intent.getLongExtra(EXTRA_POSITION_MS, 0L);
                seekToPosition(posMs);
                break;
            }
            case ACTION_SET_MODES:
                if (intent.hasExtra(EXTRA_SHUFFLE)) {
                    shuffleMode = intent.getBooleanExtra(EXTRA_SHUFFLE, false);
                }
                if (intent.hasExtra(EXTRA_REPEAT)) {
                    String r = intent.getStringExtra(EXTRA_REPEAT);
                    repeatMode = r != null ? r : "off";
                }
                break;
            case ACTION_UPDATE_QUEUE:
                updateQueueFromIntent(intent);
                if (intent.hasExtra(EXTRA_SHUFFLE)) {
                    shuffleMode = intent.getBooleanExtra(EXTRA_SHUFFLE, false);
                }
                if (intent.hasExtra(EXTRA_REPEAT)) {
                    String r = intent.getStringExtra(EXTRA_REPEAT);
                    repeatMode = r != null ? r : "off";
                }
                break;
            case ACTION_REPOST_NOTIFICATION:
                if (isSessionActive) {
                    showForegroundNotification();
                }
                break;
            case ACTION_CLOSE:
                closeService();
                break;
            default:
                break;
        }
        return START_NOT_STICKY;
    }

    private void handlePlayTrackIntent(Intent intent) {
        currentTrackId = safeString(intent.getStringExtra(EXTRA_TRACK_ID));
        currentTitle = safeString(intent.getStringExtra(EXTRA_TITLE));
        if (currentTitle.isEmpty()) currentTitle = "Lace Player";
        currentArtist = safeString(intent.getStringExtra(EXTRA_ARTIST));
        currentAlbum = safeString(intent.getStringExtra(EXTRA_ALBUM));
        currentUri = safeString(intent.getStringExtra(EXTRA_URI));
        currentCoverPath = safeString(intent.getStringExtra(EXTRA_COVER_PATH));
        currentDurationMs = Math.max(0L, intent.getLongExtra(EXTRA_DURATION_MS, 0L));
        boolean shouldPlay = intent.getBooleanExtra(EXTRA_IS_PLAYING, true);
        long startPositionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, 0L));
        lastKnownPositionMs = startPositionMs;
        if (intent.hasExtra(EXTRA_SHUFFLE)) {
            shuffleMode = intent.getBooleanExtra(EXTRA_SHUFFLE, false);
        }
        if (intent.hasExtra(EXTRA_REPEAT)) {
            String r = intent.getStringExtra(EXTRA_REPEAT);
            repeatMode = r != null ? r : "off";
        }

        updateQueueFromIntent(intent);
        currentArtwork = loadArtworkBitmap(currentCoverPath, currentUri);

        isSessionActive = true;
        isPlaying = shouldPlay;
        mediaSession.setActive(true);
        updateMediaSessionMetadata();
        updateMediaSessionState();
        showForegroundNotification();

        if (!currentUri.isEmpty()) {
            startNativeAudio(currentUri, startPositionMs, shouldPlay);
        } else {
            releasePlayer();
            isPrepared = false;
            notifyListenerState();
        }
    }

    private void updateQueueFromIntent(Intent intent) {
        ArrayList<String> ids = intent.getStringArrayListExtra(EXTRA_QUEUE_IDS);
        if (ids == null) return;

        queueIds.clear();
        queueTitles.clear();
        queueArtists.clear();
        queueAlbums.clear();
        queueUris.clear();
        queueCoverPaths.clear();
        queueDurations.clear();

        ArrayList<String> titles = intent.getStringArrayListExtra(EXTRA_QUEUE_TITLES);
        ArrayList<String> artists = intent.getStringArrayListExtra(EXTRA_QUEUE_ARTISTS);
        ArrayList<String> albums = intent.getStringArrayListExtra(EXTRA_QUEUE_ALBUMS);
        ArrayList<String> uris = intent.getStringArrayListExtra(EXTRA_QUEUE_URIS);
        ArrayList<String> covers = intent.getStringArrayListExtra(EXTRA_QUEUE_COVER_PATHS);
        long[] durations = intent.getLongArrayExtra(EXTRA_QUEUE_DURATIONS);

        queueIds.addAll(ids);
        for (int i = 0; i < ids.size(); i++) {
            queueTitles.add(titles != null && i < titles.size() ? safeString(titles.get(i)) : "");
            queueArtists.add(artists != null && i < artists.size() ? safeString(artists.get(i)) : "");
            queueAlbums.add(albums != null && i < albums.size() ? safeString(albums.get(i)) : "");
            queueUris.add(uris != null && i < uris.size() ? safeString(uris.get(i)) : "");
            queueCoverPaths.add(covers != null && i < covers.size() ? safeString(covers.get(i)) : "");
            queueDurations.add(durations != null && i < durations.length ? durations[i] : 0L);
        }
        currentQueueIndex = intent.getIntExtra(EXTRA_CURRENT_INDEX, queueIds.indexOf(currentTrackId));
    }

    private void startNativeAudio(String uriString, long startPositionMs, boolean shouldPlay) {
        releasePlayer();
        isPrepared = false;

        if (shouldPlay && !requestAudioFocus()) {
            isPlaying = false;
            updateMediaSessionState();
            showForegroundNotification();
            notifyListenerState();
            return;
        }

        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mediaPlayer.setAudioAttributes(
                    new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
            );
            mediaPlayer.setDataSource(getApplicationContext(), Uri.parse(uriString));
            mediaPlayer.setOnPreparedListener(mp -> {
                isPrepared = true;
                currentDurationMs = Math.max(currentDurationMs, mp.getDuration());
                if (startPositionMs > 0) {
                    mp.seekTo((int) Math.min(startPositionMs, currentDurationMs));
                }
                updateMediaSessionMetadata();
                if (shouldPlay) {
                    mp.start();
                    isPlaying = true;
                    startProgressLoop();
                } else {
                    isPlaying = false;
                }
                updateMediaSessionState();
                showForegroundNotification();
                notifyListenerState();
            });
            mediaPlayer.setOnCompletionListener(mp -> {
                stopProgressLoop();
                if ("one".equals(repeatMode)) {
                    lastKnownPositionMs = 0L;
                    try {
                        mp.seekTo(0);
                        mp.start();
                        isPlaying = true;
                        startProgressLoop();
                        updateMediaSessionState();
                        showForegroundNotification();
                        notifyListenerState();
                        return;
                    } catch (IllegalStateException ignored) {
                        // Si falla el reinicio directo, volver a preparar
                    }
                    if (!currentUri.isEmpty()) {
                        startNativeAudio(currentUri, 0L, true);
                    }
                    return;
                }
                if (!queueIds.isEmpty()) {
                    handleSkip(1, true);
                } else {
                    isPlaying = false;
                    updateMediaSessionState();
                    showForegroundNotification();
                    notifyListenerState();
                }
            });
            mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                stopProgressLoop();
                isPlaying = false;
                isPrepared = false;
                updateMediaSessionState();
                showForegroundNotification();
                ServiceEventListener listener = eventListener;
                if (listener != null) {
                    listener.onPlaybackError("No se pudo reproducir el archivo (error " + what + ")");
                }
                return true;
            });
            mediaPlayer.prepareAsync();
        } catch (Exception e) {
            isPlaying = false;
            isPrepared = false;
            updateMediaSessionState();
            showForegroundNotification();
            ServiceEventListener listener = eventListener;
            if (listener != null) {
                listener.onPlaybackError(e.getMessage() != null ? e.getMessage() : "Error abriendo audio");
            }
        }
    }

    private void pausePlayback() {
        stopProgressLoop();
        isPlaying = false;
        if (mediaPlayer != null && isPrepared) {
            try {
                lastKnownPositionMs = mediaPlayer.getCurrentPosition();
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                }
            } catch (IllegalStateException ignored) {
                // Ignorar
            }
        }
        updateMediaSessionState();
        if (isSessionActive) {
            showForegroundNotification();
        }
        notifyListenerState();
    }

    private void resumePlayback() {
        if (!isSessionActive) return;

        if (mediaPlayer != null && isPrepared) {
            if (requestAudioFocus()) {
                try {
                    mediaPlayer.start();
                    isPlaying = true;
                    startProgressLoop();
                } catch (IllegalStateException ignored) {
                    isPlaying = false;
                }
            }
        } else if (!currentUri.isEmpty()) {
            startNativeAudio(currentUri, lastKnownPositionMs, true);
            return;
        } else {
            isPlaying = true;
        }

        updateMediaSessionState();
        showForegroundNotification();
        notifyListenerState();
    }

    private void seekToPosition(long positionMs) {
        long clamped = Math.max(0L, currentDurationMs > 0 ? Math.min(positionMs, currentDurationMs) : positionMs);
        lastKnownPositionMs = clamped;
        if (mediaPlayer != null && isPrepared) {
            try {
                mediaPlayer.seekTo((int) clamped);
            } catch (IllegalStateException ignored) {
                // Ignorar
            }
        }
        updateMediaSessionState();
        notifyListenerState();
    }

    private void handleSkip(int direction, boolean isAutoComplete) {
        if (!isAutoComplete && direction < 0 && lastKnownPositionMs > 3000L) {
            seekToPosition(0L);
            emitMediaAction("seek", currentTrackId, 0.0);
            return;
        }

        if (queueIds.isEmpty()) {
            emitMediaAction(direction > 0 ? "next" : "prev", currentTrackId, null);
            return;
        }

        int idx = currentQueueIndex;
        if (idx < 0) idx = queueIds.indexOf(currentTrackId);
        int size = queueIds.size();
        int nextIdx = idx + direction;

        if (nextIdx >= size) {
            if (isAutoComplete && "off".equals(repeatMode)) {
                isPlaying = false;
                lastKnownPositionMs = 0L;
                stopProgressLoop();
                updateMediaSessionState();
                showForegroundNotification();
                notifyListenerState();
                return;
            }
            nextIdx = 0;
        } else if (nextIdx < 0) {
            nextIdx = size - 1;
        }

        currentQueueIndex = nextIdx;
        currentTrackId = queueIds.get(nextIdx);
        currentTitle = queueTitles.get(nextIdx);
        currentArtist = queueArtists.get(nextIdx);
        currentAlbum = queueAlbums.get(nextIdx);
        currentUri = queueUris.get(nextIdx);
        currentCoverPath = nextIdx < queueCoverPaths.size() ? queueCoverPaths.get(nextIdx) : "";
        currentDurationMs = queueDurations.get(nextIdx);
        currentArtwork = loadArtworkBitmap(currentCoverPath, currentUri);
        lastKnownPositionMs = 0L;
        isSessionActive = true;
        isPlaying = true;
        updateMediaSessionMetadata();
        updateMediaSessionState();
        showForegroundNotification();
        notifyListenerState();

        if (!currentUri.isEmpty()) {
            startNativeAudio(currentUri, 0L, true);
        }
    }

    private void closeService() {
        isSessionActive = false;
        isPlaying = false;
        stopProgressLoop();
        releasePlayer();
        abandonAudioFocus();
        if (mediaSession != null) {
            mediaSession.setActive(false);
        }
        emitMediaAction("close", currentTrackId, null);
        stopForeground(STOP_FOREGROUND_REMOVE);
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
        stopSelf();
    }

    private void initMediaSession() {
        mediaSession = new MediaSessionCompat(this, "LacePlayerSession");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                resumePlayback();
                emitMediaAction("play", currentTrackId, lastKnownPositionMs / 1000.0);
            }

            @Override
            public void onPause() {
                pausePlayback();
                emitMediaAction("pause", currentTrackId, lastKnownPositionMs / 1000.0);
            }

            @Override
            public void onSkipToNext() {
                handleSkip(1, false);
            }

            @Override
            public void onSkipToPrevious() {
                handleSkip(-1, false);
            }

            @Override
            public void onSeekTo(long pos) {
                seekToPosition(pos);
                emitMediaAction("seek", currentTrackId, pos / 1000.0);
            }

            @Override
            public void onStop() {
                closeService();
            }
        });
    }

    private Bitmap loadArtworkBitmap(String coverPath, String uriString) {
        if (!coverPath.isEmpty()) {
            File file = new File(coverPath);
            if (file.exists()) {
                Bitmap decoded = BitmapFactory.decodeFile(coverPath);
                if (decoded != null) return decoded;
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !uriString.isEmpty()) {
            try {
                Bitmap thumb = getContentResolver().loadThumbnail(Uri.parse(uriString), new Size(512, 512), null);
                if (thumb != null) return thumb;
            } catch (Exception ignored) {
                // Usar artwork pixelart por defecto
            }
        }
        return fallbackArtwork;
    }

    private Bitmap createRetroFallbackArtwork() {
        Bitmap brand = BitmapFactory.decodeResource(getResources(), R.drawable.lace_brand_art);
        if (brand != null) {
            return brand;
        }
        int size = 256;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        Paint paint = new Paint();
        paint.setAntiAlias(false);

        // Fondo oscuro Pixelwave
        paint.setColor(PIXELWAVE_BG);
        canvas.drawRect(0, 0, size, size, paint);

        // Cuadrícula sutil
        paint.setColor(PIXELWAVE_SURFACE);
        for (int i = 0; i < size; i += 32) {
            canvas.drawRect(i, 0, i + 2, size, paint);
            canvas.drawRect(0, i, size, i + 2, paint);
        }

        // Marco cian retro
        paint.setColor(PIXELWAVE_ACCENT);
        int border = 14;
        canvas.drawRect(border, border, size - border, border + 6, paint);
        canvas.drawRect(border, size - border - 6, size - border, size - border, paint);
        canvas.drawRect(border, border, border + 6, size - border, paint);
        canvas.drawRect(size - border - 6, border, size - border, size - border, paint);

        // Barras pixelart de ecualizador centradas
        int[] heights = new int[]{ 38, 72, 118, 92, 134, 68, 48 };
        int barW = 16;
        int gap = 8;
        int totalW = heights.length * barW + (heights.length - 1) * gap;
        int startX = (size - totalW) / 2;
        int baseY = 186;
        for (int i = 0; i < heights.length; i++) {
            int x = startX + i * (barW + gap);
            canvas.drawRect(x, baseY - heights[i], x + barW, baseY, paint);
        }

        return bmp;
    }

    private void updateMediaSessionMetadata() {
        Bitmap art = currentArtwork != null ? currentArtwork : fallbackArtwork;
        MediaMetadataCompat.Builder builder = new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, currentTrackId)
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs);
        if (art != null) {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art);
        }
        mediaSession.setMetadata(builder.build());
    }

    private void updateMediaSessionState() {
        long actions = PlaybackStateCompat.ACTION_PLAY
                | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                | PlaybackStateCompat.ACTION_SEEK_TO
                | PlaybackStateCompat.ACTION_STOP;

        int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
        PlaybackStateCompat playbackState = new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(state, lastKnownPositionMs, isPlaying ? 1.0f : 0.0f)
                .build();
        mediaSession.setPlaybackState(playbackState);
    }

    private void showForegroundNotification() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private Notification buildNotification() {
        Intent openAppIntent = new Intent(this, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                100,
                openAppIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Action prevAction = new NotificationCompat.Action(
                R.drawable.ic_media_prev,
                "Anterior",
                servicePendingIntent(ACTION_PREV, 101)
        );
        NotificationCompat.Action playPauseAction = new NotificationCompat.Action(
                isPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play,
                isPlaying ? "Pausar" : "Reproducir",
                servicePendingIntent(ACTION_TOGGLE, 102)
        );
        NotificationCompat.Action nextAction = new NotificationCompat.Action(
                R.drawable.ic_media_next,
                "Siguiente",
                servicePendingIntent(ACTION_NEXT, 103)
        );
        NotificationCompat.Action closeAction = new NotificationCompat.Action(
                R.drawable.ic_media_close,
                "Cerrar",
                servicePendingIntent(ACTION_CLOSE, 104)
        );

        PendingIntent deleteIntent = servicePendingIntent(ACTION_REPOST_NOTIFICATION, 105);
        Bitmap largeIcon = currentArtwork != null ? currentArtwork : fallbackArtwork;

        String subtitle = currentArtist.isEmpty() ? currentAlbum : currentArtist;
        String subText = currentAlbum.isEmpty() ? "▸ LACE PLAYER" : ("▸ " + currentAlbum.toUpperCase());

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_music)
                .setLargeIcon(largeIcon)
                .setContentTitle(currentTitle)
                .setContentText(subtitle)
                .setSubText(subText)
                .setColor(PIXELWAVE_ACCENT)
                .setColorized(true)
                .setContentIntent(contentIntent)
                .setDeleteIntent(deleteIntent)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setAutoCancel(false)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .addAction(prevAction)
                .addAction(playPauseAction)
                .addAction(nextAction)
                .addAction(closeAction)
                .setStyle(
                        new MediaStyle()
                                .setMediaSession(mediaSession.getSessionToken())
                                .setShowActionsInCompactView(0, 1, 2)
                )
                .build();
    }

    private PendingIntent servicePendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, LacePlaybackService.class);
        intent.setAction(action);
        return PendingIntent.getService(
                this,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createNotificationChannel() {
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Reproducción de audio",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Controles persistentes de Lace Player en barra y pantalla bloqueada");
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(false);
        channel.setSound(null, null);
        if (notificationManager != null) {
            notificationManager.createNotificationChannel(channel);
        }
    }

    private boolean requestAudioFocus() {
        if (audioManager == null) return true;
        if (focusRequest == null) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(
                            new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_MEDIA)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                    .build()
                    )
                    .setOnAudioFocusChangeListener(focusChangeListener)
                    .build();
        }
        return audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonAudioFocus() {
        if (audioManager != null && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        }
    }

    private void startProgressLoop() {
        stopProgressLoop();
        lastMediaSessionSyncMs = android.os.SystemClock.elapsedRealtime();
        mainHandler.postDelayed(progressRunnable, 150L);
    }

    private void stopProgressLoop() {
        mainHandler.removeCallbacks(progressRunnable);
    }

    private void releasePlayer() {
        if (mediaPlayer != null) {
            try {
                mediaPlayer.stop();
            } catch (IllegalStateException ignored) {
                // Ignorar
            }
            mediaPlayer.release();
            mediaPlayer = null;
        }
    }

    private void notifyListenerState() {
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onPlaybackState(
                    currentTrackId,
                    isPlaying,
                    lastKnownPositionMs / 1000.0,
                    currentDurationMs / 1000.0
            );
        }
    }

    private void emitMediaAction(String action, @Nullable String trackId, @Nullable Double positionSeconds) {
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            listener.onMediaAction(action, trackId, positionSeconds);
        }
    }

    private static String safeString(@Nullable String value) {
        return value != null ? value : "";
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        stopProgressLoop();
        releasePlayer();
        abandonAudioFocus();
        try {
            unregisterReceiver(noisyReceiver);
        } catch (IllegalArgumentException ignored) {
            // Ya desregistrado
        }
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
