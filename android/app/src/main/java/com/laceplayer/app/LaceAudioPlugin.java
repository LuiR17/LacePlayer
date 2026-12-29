package com.laceplayer.app;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.IntentSender;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Size;

import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
        name = "LaceAudio",
        permissions = {
                @Permission(
                        alias = "audio",
                        strings = { Manifest.permission.READ_MEDIA_AUDIO }
                ),
                @Permission(
                        alias = "storage",
                        strings = { Manifest.permission.READ_EXTERNAL_STORAGE }
                ),
                @Permission(
                        alias = "notifications",
                        strings = { Manifest.permission.POST_NOTIFICATIONS }
                )
        }
)
public class LaceAudioPlugin extends Plugin implements LacePlaybackService.ServiceEventListener {

    private static final int REQUEST_DELETE_TRACK = 9417;
    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor();
    private PluginCall pendingDeleteCall = null;

    @Override
    public void load() {
        super.load();
        LacePlaybackService.setEventListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        LacePlaybackService.setEventListener(null);
        scanExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getPlaybackState(PluginCall call) {
        LacePlaybackService.PlaybackSnapshot snap = LacePlaybackService.getCurrentSnapshot();
        JSObject result = new JSObject();
        if (snap == null || !snap.active) {
            result.put("active", false);
            call.resolve(result);
            return;
        }
        result.put("active", true);
        result.put("trackId", snap.trackId);
        result.put("isPlaying", snap.isPlaying);
        result.put("position", snap.position);
        result.put("duration", snap.duration);
        result.put("shuffle", snap.shuffle);
        result.put("repeat", snap.repeat);
        JSArray ids = new JSArray();
        for (String id : snap.queueIds) {
            ids.put(id);
        }
        result.put("queueIds", ids);
        call.resolve(result);
    }

    @PluginMethod
    public void scanLibrary(PluginCall call) {
        String permissionAlias = getAudioPermissionAlias();
        if (getPermissionState(permissionAlias) != PermissionState.GRANTED) {
            requestPermissionForAlias(permissionAlias, call, "audioPermissionCallback");
            return;
        }
        performScanAsync(call);
    }

    @PermissionCallback
    private void audioPermissionCallback(PluginCall call) {
        String permissionAlias = getAudioPermissionAlias();
        if (getPermissionState(permissionAlias) != PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("permissionGranted", false);
            result.put("tracks", new JSArray());
            result.put("folders", new JSArray());
            call.resolve(result);
            return;
        }
        performScanAsync(call);
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "folderPickedCallback");
    }

    @PluginMethod
    public void downloadAndSaveCover(PluginCall call) {
        String urlString = call.getString("url", "");
        String trackId = call.getString("trackId", "track");
        String userAgent = call.getString("userAgent", "LacePlayer/1.0 (lovelacesoftwarestudio@gmail.com)");

        if (urlString == null || urlString.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("saved", false);
            empty.put("message", "URL de portada vacía.");
            call.resolve(empty);
            return;
        }

        scanExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = urlString;
                int status = 0;

                // Seguir redirecciones (Cover Art Archive redirige 307 hacia archive.org)
                for (int hop = 0; hop < 5; hop++) {
                    if (conn != null) conn.disconnect();
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(12000);
                    conn.setRequestProperty("User-Agent", userAgent);
                    conn.connect();
                    status = conn.getResponseCode();
                    if (status == HttpURLConnection.HTTP_MOVED_TEMP
                            || status == HttpURLConnection.HTTP_MOVED_PERM
                            || status == 307
                            || status == 308) {
                        String location = conn.getHeaderField("Location");
                        if (location == null || location.isEmpty()) break;
                        currentUrl = location;
                        continue;
                    }
                    break;
                }

                if (conn == null || status != HttpURLConnection.HTTP_OK) {
                    JSObject notFound = new JSObject();
                    notFound.put("saved", false);
                    notFound.put("status", status);
                    String friendlyMsg;
                    if (status == 404) {
                        friendlyMsg = "Este álbum no tiene portada disponible.";
                    } else if (status == 503 || status == 429) {
                        friendlyMsg = "El servicio de portadas está ocupado. Inténtalo más tarde.";
                    } else {
                        friendlyMsg = "No se pudo descargar la portada en este momento.";
                    }
                    notFound.put("message", friendlyMsg);
                    call.resolve(notFound);
                    return;
                }

                Bitmap decoded;
                try (InputStream is = conn.getInputStream()) {
                    decoded = BitmapFactory.decodeStream(is);
                }

                if (decoded == null) {
                    JSObject invalid = new JSObject();
                    invalid.put("saved", false);
                    invalid.put("message", "La imagen descargada no es válida.");
                    call.resolve(invalid);
                    return;
                }

                File artDir = new File(getContext().getFilesDir(), "lace_custom_art");
                if (!artDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    artDir.mkdirs();
                }

                String safeId = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
                File outFile = new File(artDir, "mb_" + safeId + "_" + System.currentTimeMillis() + ".jpg");
                Bitmap scaled = scaleDownIfNeeded(decoded, 640);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    scaled.compress(Bitmap.CompressFormat.JPEG, 88, fos);
                }
                if (scaled != decoded) {
                    scaled.recycle();
                }
                decoded.recycle();

                String path = outFile.getAbsolutePath();
                JSObject ok = new JSObject();
                ok.put("saved", true);
                ok.put("coverPath", path);
                ok.put("coverUrl", "file://" + path);
                call.resolve(ok);
            } catch (Exception e) {
                JSObject fail = new JSObject();
                fail.put("saved", false);
                fail.put("message", "No se pudo descargar la portada. Revisa tu conexión.");
                call.resolve(fail);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void pickImage(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "imagePickedCallback");
    }

    @ActivityCallback
    private void imagePickedCallback(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }

        Uri imageUri = result.getData().getData();
        if (imageUri == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }

        String trackId = call.getString("trackId", "track");
        String safeId = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");

        try (InputStream is = getContext().getContentResolver().openInputStream(imageUri)) {
            if (is == null) {
                call.reject("No se pudo abrir la imagen seleccionada.");
                return;
            }
            Bitmap decoded = BitmapFactory.decodeStream(is);
            if (decoded == null) {
                call.reject("El archivo seleccionado no es una imagen válida.");
                return;
            }

            File artDir = new File(getContext().getFilesDir(), "lace_custom_art");
            if (!artDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                artDir.mkdirs();
            }

            String fileName = "custom_" + safeId + "_" + System.currentTimeMillis() + ".jpg";
            File outFile = new File(artDir, fileName);
            Bitmap scaled = scaleDownIfNeeded(decoded, 640);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                scaled.compress(Bitmap.CompressFormat.JPEG, 88, fos);
            }
            if (scaled != decoded) {
                scaled.recycle();
            }
            decoded.recycle();

            String path = outFile.getAbsolutePath();
            JSObject response = new JSObject();
            response.put("cancelled", false);
            response.put("coverPath", path);
            response.put("coverUrl", "file://" + path);
            call.resolve(response);
        } catch (Exception e) {
            call.reject("Error guardando la portada: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void folderPickedCallback(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }

        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }

        try {
            int takeFlags = result.getData().getFlags()
                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Exception ignored) {
            // Algunos proveedores no soportan permisos persistentes
        }

        String resolvedPath = resolveTreeUriToPath(treeUri);
        String label = extractFolderLabel(resolvedPath);
        JSObject response = new JSObject();
        response.put("cancelled", false);
        response.put("path", resolvedPath);
        response.put("label", label);
        response.put("treeUri", treeUri.toString());
        call.resolve(response);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(result);
    }

    @PluginMethod
    public void playTrack(PluginCall call) {
        Intent intent = new Intent(getContext(), LacePlaybackService.class);
        intent.setAction(LacePlaybackService.ACTION_PLAY_TRACK);
        intent.putExtra(LacePlaybackService.EXTRA_TRACK_ID, call.getString("id", ""));
        intent.putExtra(LacePlaybackService.EXTRA_TITLE, call.getString("title", "Lace Player"));
        intent.putExtra(LacePlaybackService.EXTRA_ARTIST, call.getString("artist", ""));
        intent.putExtra(LacePlaybackService.EXTRA_ALBUM, call.getString("album", ""));
        intent.putExtra(LacePlaybackService.EXTRA_URI, call.getString("uri", ""));
        intent.putExtra(LacePlaybackService.EXTRA_COVER_PATH, call.getString("coverPath", ""));
        intent.putExtra(LacePlaybackService.EXTRA_DURATION_MS, Math.round(call.getDouble("duration", 0.0) * 1000.0));
        intent.putExtra(LacePlaybackService.EXTRA_POSITION_MS, Math.round(call.getDouble("position", 0.0) * 1000.0));
        intent.putExtra(LacePlaybackService.EXTRA_IS_PLAYING, call.getBoolean("isPlaying", true));
        intent.putExtra(LacePlaybackService.EXTRA_SHUFFLE, call.getBoolean("shuffle", false));
        intent.putExtra(LacePlaybackService.EXTRA_REPEAT, call.getString("repeat", "off"));
        intent.putExtra(LacePlaybackService.EXTRA_CURRENT_INDEX, call.getInt("currentIndex", 0));

        JSArray queue = call.getArray("queue");
        if (queue != null) {
            ArrayList<String> ids = new ArrayList<>();
            ArrayList<String> titles = new ArrayList<>();
            ArrayList<String> artists = new ArrayList<>();
            ArrayList<String> albums = new ArrayList<>();
            ArrayList<String> uris = new ArrayList<>();
            ArrayList<String> coverPaths = new ArrayList<>();
            long[] durations = new long[queue.length()];

            for (int i = 0; i < queue.length(); i++) {
                JSONObject item = queue.optJSONObject(i);
                if (item == null) continue;
                ids.add(item.optString("id", ""));
                titles.add(item.optString("title", ""));
                artists.add(item.optString("artist", ""));
                albums.add(item.optString("album", ""));
                uris.add(item.optString("uri", ""));
                coverPaths.add(item.optString("coverPath", ""));
                durations[i] = Math.round(item.optDouble("duration", 0.0) * 1000.0);
            }

            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_IDS, ids);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_TITLES, titles);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_ARTISTS, artists);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_ALBUMS, albums);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_URIS, uris);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_COVER_PATHS, coverPaths);
            intent.putExtra(LacePlaybackService.EXTRA_QUEUE_DURATIONS, durations);
        }

        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        sendServiceAction(LacePlaybackService.ACTION_PAUSE);
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        sendServiceAction(LacePlaybackService.ACTION_RESUME);
        call.resolve();
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        Intent intent = new Intent(getContext(), LacePlaybackService.class);
        intent.setAction(LacePlaybackService.ACTION_SEEK);
        intent.putExtra(LacePlaybackService.EXTRA_POSITION_MS, Math.round(call.getDouble("position", 0.0) * 1000.0));
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void setModes(PluginCall call) {
        Intent intent = new Intent(getContext(), LacePlaybackService.class);
        intent.setAction(LacePlaybackService.ACTION_SET_MODES);
        if (call.getData().has("shuffle")) {
            intent.putExtra(LacePlaybackService.EXTRA_SHUFFLE, call.getBoolean("shuffle", false));
        }
        if (call.getData().has("repeat")) {
            intent.putExtra(LacePlaybackService.EXTRA_REPEAT, call.getString("repeat", "off"));
        }
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void updateQueue(PluginCall call) {
        Intent intent = new Intent(getContext(), LacePlaybackService.class);
        intent.setAction(LacePlaybackService.ACTION_UPDATE_QUEUE);
        intent.putExtra(LacePlaybackService.EXTRA_CURRENT_INDEX, call.getInt("currentIndex", -1));
        if (call.getData().has("shuffle")) {
            intent.putExtra(LacePlaybackService.EXTRA_SHUFFLE, call.getBoolean("shuffle", false));
        }
        if (call.getData().has("repeat")) {
            intent.putExtra(LacePlaybackService.EXTRA_REPEAT, call.getString("repeat", "off"));
        }

        JSArray queue = call.getArray("queue");
        if (queue != null) {
            ArrayList<String> ids = new ArrayList<>();
            ArrayList<String> titles = new ArrayList<>();
            ArrayList<String> artists = new ArrayList<>();
            ArrayList<String> albums = new ArrayList<>();
            ArrayList<String> uris = new ArrayList<>();
            ArrayList<String> coverPaths = new ArrayList<>();
            long[] durations = new long[queue.length()];

            for (int i = 0; i < queue.length(); i++) {
                JSONObject item = queue.optJSONObject(i);
                if (item == null) continue;
                ids.add(item.optString("id", ""));
                titles.add(item.optString("title", ""));
                artists.add(item.optString("artist", ""));
                albums.add(item.optString("album", ""));
                uris.add(item.optString("uri", ""));
                coverPaths.add(item.optString("coverPath", ""));
                durations[i] = Math.round(item.optDouble("duration", 0.0) * 1000.0);
            }

            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_IDS, ids);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_TITLES, titles);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_ARTISTS, artists);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_ALBUMS, albums);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_URIS, uris);
            intent.putStringArrayListExtra(LacePlaybackService.EXTRA_QUEUE_COVER_PATHS, coverPaths);
            intent.putExtra(LacePlaybackService.EXTRA_QUEUE_DURATIONS, durations);
        }

        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void deleteTrack(PluginCall call) {
        String uriString = call.getString("uri", "");
        if (uriString == null || uriString.isEmpty()) {
            JSObject result = new JSObject();
            result.put("deleted", false);
            result.put("message", "URI de audio no válida.");
            call.resolve(result);
            return;
        }

        Uri targetUri = Uri.parse(uriString);
        ContentResolver resolver = getContext().getContentResolver();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                PendingIntent deleteIntent = MediaStore.createDeleteRequest(
                        resolver,
                        Collections.singletonList(targetUri)
                );
                Activity activity = getActivity();
                if (activity == null) {
                    call.reject("No hay actividad activa para confirmar la eliminación.");
                    return;
                }
                pendingDeleteCall = call;
                activity.startIntentSenderForResult(
                        deleteIntent.getIntentSender(),
                        REQUEST_DELETE_TRACK,
                        null,
                        0,
                        0,
                        0
                );
                return;
            } catch (IntentSender.SendIntentException e) {
                pendingDeleteCall = null;
                call.reject("No se pudo abrir la confirmación de borrado: " + e.getMessage());
                return;
            } catch (Exception e) {
                pendingDeleteCall = null;
                call.reject("Error solicitando borrado: " + e.getMessage());
                return;
            }
        }

        try {
            int deleted = resolver.delete(targetUri, null, null);
            JSObject result = new JSObject();
            result.put("deleted", deleted > 0);
            call.resolve(result);
        } catch (Exception e) {
            JSObject result = new JSObject();
            result.put("deleted", false);
            result.put("message", e.getMessage() != null ? e.getMessage() : "No se pudo eliminar el archivo.");
            call.resolve(result);
        }
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_DELETE_TRACK && pendingDeleteCall != null) {
            PluginCall call = pendingDeleteCall;
            pendingDeleteCall = null;
            JSObject result = new JSObject();
            result.put("deleted", resultCode == Activity.RESULT_OK);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void readLocalLyrics(PluginCall call) {
        String folderPath = call.getString("folderPath", "");
        String fileName = call.getString("fileName", "");
        JSObject result = new JSObject();
        result.put("found", false);

        if (folderPath == null || folderPath.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.resolve(result);
            return;
        }

        int dot = fileName.lastIndexOf('.');
        String baseName = dot > 0 ? fileName.substring(0, dot) : fileName;
        File lrcFile = new File(folderPath, baseName + ".lrc");

        if (!lrcFile.exists() || !lrcFile.canRead() || lrcFile.length() > 512 * 1024) {
            call.resolve(result);
            return;
        }

        try (FileInputStream fis = new FileInputStream(lrcFile);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            while ((read = fis.read(buffer)) != -1) {
                baos.write(buffer, 0, read);
            }
            result.put("found", true);
            result.put("content", baos.toString(StandardCharsets.UTF_8.name()));
            call.resolve(result);
        } catch (Exception ignored) {
            call.resolve(result);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        sendServiceAction(LacePlaybackService.ACTION_CLOSE);
        call.resolve();
    }

    private void sendServiceAction(String action) {
        Intent intent = new Intent(getContext(), LacePlaybackService.class);
        intent.setAction(action);
        getContext().startService(intent);
    }

    private String getAudioPermissionAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "audio" : "storage";
    }

    private void performScanAsync(PluginCall call) {
        scanExecutor.execute(() -> performScan(call));
    }

    private void performScan(PluginCall call) {
        JSArray tracks = new JSArray();
        Map<String, FolderAccumulator> folderMap = new LinkedHashMap<>();
        Map<Long, String> albumArtCache = new HashMap<>();

        File artDir = new File(getContext().getCacheDir(), "lace_art");
        if (!artDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            artDir.mkdirs();
        }

        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String[] projection = new String[]{
                MediaStore.Audio.Media._ID,
                MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM,
                MediaStore.Audio.Media.ALBUM_ID,
                MediaStore.Audio.Media.DURATION,
                MediaStore.Audio.Media.DISPLAY_NAME,
                MediaStore.Audio.Media.DATA,
                MediaStore.Audio.Media.YEAR
        };

        String selection = MediaStore.Audio.Media.DURATION + " > 0";
        String sortOrder = MediaStore.Audio.Media.TITLE + " ASC";

        try (Cursor cursor = resolver.query(collection, projection, selection, null, sortOrder)) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                int titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                int artistCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                int albumCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                int albumIdCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID);
                int durationCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
                int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
                int dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA);
                int yearCol = cursor.getColumnIndex(MediaStore.Audio.Media.YEAR);

                while (cursor.moveToNext()) {
                    long id = cursor.getLong(idCol);
                    String title = safe(cursor.getString(titleCol), "Sin título");
                    String artist = safe(cursor.getString(artistCol), "Desconocido");
                    if ("<unknown>".equalsIgnoreCase(artist)) artist = "Desconocido";
                    String album = safe(cursor.getString(albumCol), "Sin álbum");
                    if ("<unknown>".equalsIgnoreCase(album)) album = "Sin álbum";
                    long albumId = albumIdCol >= 0 ? cursor.getLong(albumIdCol) : -1L;
                    long durationMs = cursor.getLong(durationCol);
                    String fileName = safe(cursor.getString(nameCol), title);
                    String rawPath = dataCol >= 0 ? safe(cursor.getString(dataCol), "") : "";
                    String folderPath = extractFolderPath(rawPath, album);
                    String folderLabel = extractFolderLabel(folderPath);
                    Uri contentUri = ContentUris.withAppendedId(collection, id);

                    String coverPath = resolveCoverArtPath(resolver, artDir, contentUri, id, albumId, albumArtCache);

                    JSObject track = new JSObject();
                    track.put("id", "ms-" + id);
                    track.put("title", title);
                    track.put("artist", artist);
                    track.put("album", album);
                    track.put("duration", Math.max(1, Math.round(durationMs / 1000.0)));
                    track.put("folderPath", folderPath);
                    track.put("fileName", fileName);
                    track.put("uri", contentUri.toString());
                    track.put("format", extractFormat(fileName));
                    if (coverPath != null && !coverPath.isEmpty()) {
                        track.put("coverPath", coverPath);
                        track.put("coverUrl", "file://" + coverPath);
                    }
                    if (yearCol >= 0 && cursor.getInt(yearCol) > 0) {
                        track.put("year", cursor.getInt(yearCol));
                    }
                    tracks.put(track);

                    FolderAccumulator acc = folderMap.get(folderPath);
                    if (acc == null) {
                        acc = new FolderAccumulator(folderPath, folderLabel, shouldIncludeByDefault(folderPath));
                        folderMap.put(folderPath, acc);
                    }
                    acc.trackCount += 1;
                }
            }
        } catch (Exception e) {
            call.reject("Error escaneando audio del dispositivo: " + e.getMessage());
            return;
        }

        JSArray folders = new JSArray();
        for (FolderAccumulator acc : folderMap.values()) {
            JSObject folder = new JSObject();
            folder.put("id", "f-" + Integer.toHexString(acc.path.hashCode()));
            folder.put("path", acc.path);
            folder.put("label", acc.label);
            folder.put("included", acc.defaultIncluded);
            folder.put("trackCount", acc.trackCount);
            folders.put(folder);
        }

        JSObject result = new JSObject();
        result.put("permissionGranted", true);
        result.put("tracks", tracks);
        result.put("folders", folders);
        call.resolve(result);
    }

    @Nullable
    private String resolveCoverArtPath(
            ContentResolver resolver,
            File artDir,
            Uri trackUri,
            long trackId,
            long albumId,
            Map<Long, String> albumArtCache
    ) {
        if (albumId > 0 && albumArtCache.containsKey(albumId)) {
            String cached = albumArtCache.get(albumId);
            return cached != null && !cached.isEmpty() ? cached : null;
        }

        String fileKey = albumId > 0 ? ("album_" + albumId + ".jpg") : ("track_" + trackId + ".jpg");
        File outFile = new File(artDir, fileKey);
        if (outFile.exists() && outFile.length() > 128) {
            String path = outFile.getAbsolutePath();
            if (albumId > 0) albumArtCache.put(albumId, path);
            return path;
        }

        Bitmap bitmap = null;

        // 1. Android 10+: loadThumbnail del propio track (muy confiable con scoped storage)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                bitmap = resolver.loadThumbnail(trackUri, new Size(512, 512), null);
            } catch (Exception ignored) {
                // Continuar con fallback
            }
        }

        // 2. Fallback: portada embebida con MediaMetadataRetriever
        if (bitmap == null) {
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(getContext(), trackUri);
                byte[] embedded = retriever.getEmbeddedPicture();
                if (embedded != null && embedded.length > 0) {
                    bitmap = BitmapFactory.decodeByteArray(embedded, 0, embedded.length);
                }
            } catch (Exception ignored) {
                // Sin portada embebida
            } finally {
                try {
                    retriever.release();
                } catch (Exception ignored) {
                    // Ignorar
                }
            }
        }

        if (bitmap != null) {
            try {
                Bitmap scaled = scaleDownIfNeeded(bitmap, 512);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    scaled.compress(Bitmap.CompressFormat.JPEG, 82, fos);
                }
                if (scaled != bitmap) {
                    scaled.recycle();
                }
                bitmap.recycle();
                String path = outFile.getAbsolutePath();
                if (albumId > 0) albumArtCache.put(albumId, path);
                return path;
            } catch (Exception ignored) {
                bitmap.recycle();
            }
        }

        if (albumId > 0) albumArtCache.put(albumId, "");
        return null;
    }

    private static Bitmap scaleDownIfNeeded(Bitmap source, int maxSide) {
        int width = source.getWidth();
        int height = source.getHeight();
        int largest = Math.max(width, height);
        if (largest <= maxSide) return source;
        float ratio = (float) maxSide / (float) largest;
        int newW = Math.max(1, Math.round(width * ratio));
        int newH = Math.max(1, Math.round(height * ratio));
        return Bitmap.createScaledBitmap(source, newW, newH, true);
    }

    private static String resolveTreeUriToPath(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId != null) {
                String[] parts = docId.split(":", 2);
                String volume = parts[0];
                String relative = parts.length > 1 ? parts[1] : "";
                if ("primary".equalsIgnoreCase(volume)) {
                    File root = Environment.getExternalStorageDirectory();
                    return relative.isEmpty()
                            ? root.getAbsolutePath()
                            : new File(root, relative).getAbsolutePath();
                }
                if (!relative.isEmpty()) {
                    return "/storage/" + volume + "/" + relative;
                }
                return "/storage/" + volume;
            }
        } catch (Exception ignored) {
            // Fallback abajo
        }
        return treeUri.toString();
    }

    private static String extractFolderPath(String filePath, String fallbackAlbum) {
        if (!filePath.isEmpty()) {
            File parent = new File(filePath).getParentFile();
            if (parent != null) {
                return parent.getAbsolutePath();
            }
        }
        return "/storage/emulated/0/" + fallbackAlbum;
    }

    private static String extractFolderLabel(String folderPath) {
        int slash = folderPath.lastIndexOf('/');
        return slash >= 0 && slash < folderPath.length() - 1
                ? folderPath.substring(slash + 1)
                : folderPath;
    }

    private static boolean shouldIncludeByDefault(String folderPath) {
        String lower = folderPath.toLowerCase(Locale.ROOT);
        return !(lower.contains("whatsapp")
                || lower.contains("telegram")
                || lower.contains("ringtone")
                || lower.contains("notification")
                || lower.contains("alarm")
                || lower.contains("recording")
                || lower.contains("voice"));
    }

    private static String extractFormat(String fileName) {
        int dot = fileName.lastIndexOf('.');
        if (dot < 0 || dot >= fileName.length() - 1) return "mp3";
        String ext = fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
        switch (ext) {
            case "flac":
            case "wav":
            case "m4a":
            case "ogg":
                return ext;
            default:
                return "mp3";
        }
    }

    private static String safe(@Nullable String value, String fallback) {
        return value != null && !value.trim().isEmpty() ? value.trim() : fallback;
    }

    @Override
    public void onPlaybackState(String trackId, boolean isPlaying, double positionSeconds, double durationSeconds) {
        JSObject data = new JSObject();
        data.put("trackId", trackId);
        data.put("isPlaying", isPlaying);
        data.put("position", positionSeconds);
        data.put("duration", durationSeconds);
        notifyListeners("playbackState", data);
    }

    @Override
    public void onMediaAction(String action, @Nullable String trackId, @Nullable Double positionSeconds) {
        JSObject data = new JSObject();
        data.put("action", action);
        if (trackId != null) data.put("trackId", trackId);
        if (positionSeconds != null) data.put("position", positionSeconds);
        notifyListeners("mediaAction", data);
    }

    @Override
    public void onPlaybackError(String message) {
        JSObject data = new JSObject();
        data.put("message", message);
        notifyListeners("playbackError", data);
    }

    private static class FolderAccumulator {
        final String path;
        final String label;
        final boolean defaultIncluded;
        int trackCount = 0;

        FolderAccumulator(String path, String label, boolean defaultIncluded) {
            this.path = path;
            this.label = label;
            this.defaultIncluded = defaultIncluded;
        }
    }
}
