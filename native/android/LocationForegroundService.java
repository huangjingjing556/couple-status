package com.couplechannel.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Persistent foreground service that periodically reads GPS and reports it
 * to the couple-status backend. Runs while the app is in background or locked.
 */
public class LocationForegroundService extends Service {
    private static final String PREFS = "bg_location_cfg";
    private static final String CHANNEL_ID = "couple_location";
    private static final int NOTIF_ID = 1001;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private Runnable tick;
    private LocationManager locationManager;

    public static void saveConfig(Context ctx, String code, String token, String serverUrl, int intervalSec) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit()
            .putString("code", code)
            .putString("token", token)
            .putString("serverUrl", serverUrl)
            .putInt("intervalSec", intervalSec)
            .putBoolean("enabled", true)
            .apply();
    }

    public static void clearConfig(Context ctx) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", false).apply();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!sp.getBoolean("enabled", false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundNotification();
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        long intervalMs = Math.max(15, sp.getInt("intervalSec", 60)) * 1000L;

        tick = new Runnable() {
            @Override
            public void run() {
                reportOnce();
                handler.postDelayed(this, intervalMs);
            }
        };
        handler.post(tick);
        return START_STICKY;
    }

    private void startForegroundNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "位置共享", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("正在与 TA 共享位置");
            nm.createNotificationChannel(ch);
        }
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(this, CHANNEL_ID);
        } else {
            b = new Notification.Builder(this);
        }
        Notification notif = b
            .setContentTitle("正在与 TA 共享位置 💗")
            .setContentText("点开应用可关闭共享")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private Location bestLocation() {
        Location best = null;
        try {
            Location gps = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            Location net = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if (gps != null && (best == null || gps.getTime() > best.getTime())) best = gps;
            if (net != null && (best == null || net.getTime() > best.getTime())) best = net;
        } catch (SecurityException ignored) {}
        return best;
    }

    private void reportOnce() {
        Location loc = bestLocation();
        if (loc == null) return;
        final double lat = loc.getLatitude();
        final double lng = loc.getLongitude();
        SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        final String code = sp.getString("code", "");
        final String token = sp.getString("token", "");
        final String serverUrl = sp.getString("serverUrl", "");
        if (code.isEmpty() || token.isEmpty() || serverUrl.isEmpty()) return;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(serverUrl.replaceAll("/+$", "") + "/api/location");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                JSONObject body = new JSONObject();
                body.put("code", code);
                body.put("token", token);
                body.put("lat", lat);
                body.put("lng", lng);
                byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(out);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @Override
    public void onDestroy() {
        if (tick != null) handler.removeCallbacks(tick);
        executor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
