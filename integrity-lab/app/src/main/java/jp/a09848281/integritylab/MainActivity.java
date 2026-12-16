package jp.a09848281.integritylab;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.ProxyInfo;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.Locale;

public class MainActivity extends Activity implements LocationListener {
    private static final int REQ_LOCATION = 41;
    private static final int BG = Color.rgb(244, 247, 251);
    private static final int INK = Color.rgb(22, 34, 55);
    private static final int MUTED = Color.rgb(102, 114, 132);
    private static final int BLUE = Color.rgb(37, 99, 235);
    private static final int GREEN = Color.rgb(18, 132, 89);
    private static final int AMBER = Color.rgb(184, 111, 12);
    private static final int RED = Color.rgb(190, 54, 54);

    private TextView developerText, locationText, positionText, networkText, analysisText, logText;
    private LocationManager locationManager;
    private Location previousLocation, latestLocation;
    private boolean monitoring = false, userWantsMonitoring = false;
    private final ArrayList<String> findings = new ArrayList<>();
    private final ArrayList<String> logs = new ArrayList<>();
    private int riskScore = 0;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        setContentView(createScreen());
        refreshAll();
    }

    @Override protected void onResume() {
        super.onResume();
        refreshAll();
        if (userWantsMonitoring && hasLocationPermission()) startLocationUpdates();
    }

    @Override protected void onPause() {
        stopLocationUpdates();
        super.onPause();
    }

    private View createScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(18), dp(20), dp(18), dp(30));
        scroll.addView(page, new ScrollView.LayoutParams(-1, -2));

        page.addView(label("端末インテグリティ検査", 24, INK, true));
        addTop(page, label("ANDROID INTEGRITY LAB  ·  v1.0.0", 10, MUTED, true), 3);
        addTop(page, label("位置情報・開発者設定・ネットワークの状態を端末内で確認します。", 13, MUTED, false), 8);
        space(page, 15);

        LinearLayout notice = card();
        notice.addView(label("検査モード", 15, BLUE, true));
        addTop(notice, label("状態を読み取り、異常の可能性を表示します。設定の隠蔽・偽装・変更や、他アプリへの位置情報注入は行いません。", 12, INK, false), 7);
        page.addView(notice);
        space(page, 13);

        LinearLayout dev = card();
        dev.addView(label("① 開発者向け設定・模擬位置情報", 16, INK, true));
        developerText = label("検査中…", 13, MUTED, false);
        addTop(dev, developerText, 9);
        LinearLayout devButtons = row();
        addButton(devButtons, "開発者向け設定", BLUE, v -> openSettings(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS));
        addButton(devButtons, "位置情報設定", GREEN, v -> openSettings(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
        addTop(dev, devButtons, 10);
        page.addView(dev);
        space(page, 12);

        LinearLayout loc = card();
        loc.addView(label("② GPS・位置情報センサー", 16, INK, true));
        locationText = label("位置情報の状態を確認します。", 13, MUTED, false);
        addTop(loc, locationText, 8);
        positionText = label("位置情報の測定は停止中です。", 13, INK, false);
        addTop(loc, positionText, 8);
        LinearLayout locButtons = row();
        addButton(locButtons, "測定開始", BLUE, v -> requestAndStartMonitoring());
        addButton(locButtons, "停止", Color.rgb(91, 103, 121), v -> {
            userWantsMonitoring = false;
            stopLocationUpdates();
            updatePositionText("測定停止中");
            toast("位置情報の測定を停止しました");
        });
        addTop(loc, locButtons, 10);
        page.addView(loc);
        space(page, 12);

        LinearLayout net = card();
        net.addView(label("③ ネットワーク・VPN・プロキシ", 16, INK, true));
        networkText = label("ネットワーク状態を確認中…", 13, MUTED, false);
        addTop(net, networkText, 8);
        LinearLayout netButtons = row();
        addButton(netButtons, "VPN設定", BLUE, v -> openSettings(Settings.ACTION_VPN_SETTINGS));
        addButton(netButtons, "再検査", GREEN, v -> refreshNetwork());
        addTop(net, netButtons, 10);
        page.addView(net);
        space(page, 12);

        LinearLayout analysis = card();
        analysis.addView(label("④ 異常分析", 16, INK, true));
        analysisText = label("まだ位置情報データがありません。", 13, MUTED, false);
        addTop(analysis, analysisText, 8);
        page.addView(analysis);
        space(page, 12);

        LinearLayout logCard = card();
        logCard.addView(label("⑤ 検査ログ", 16, INK, true));
        logText = label("ログはここに表示されます。", 12, MUTED, false);
        logText.setLineSpacing(dp(3), 1f);
        addTop(logCard, logText, 8);
        Button share = button("検査レポートを共有", BLUE);
        share.setOnClickListener(v -> shareReport());
        addTop(logCard, share, 10);
        page.addView(logCard);
        space(page, 13);

        TextView footer = label(
                "注意：Androidのバージョンやメーカー実装により、一部の設定値は取得できない場合があります。"
                        + "\nMock判定は受信したLocationのOSフラグを確認するもので、他アプリの内部状態を完全に判定するものではありません。"
                        + "\nIP表示は端末のローカルIPです。外部向けグローバルIPを取得・変更・隠蔽する機能はありません。",
                11, MUTED, false);
        footer.setLineSpacing(dp(3), 1f);
        page.addView(footer);
        return scroll;
    }

    private void refreshAll() {
        refreshDeveloperSettings();
        refreshLocationStatus();
        refreshNetwork();
        refreshAnalysis();
        refreshLogs();
    }

    private void refreshDeveloperSettings() {
        boolean dev = readGlobalSetting(Settings.Global.DEVELOPMENT_SETTINGS_ENABLED);
        boolean adb = readGlobalSetting(Settings.Global.ADB_ENABLED);
        boolean legacyMock = readSecureSetting(Settings.Secure.ALLOW_MOCK_LOCATION);
        String mockText = legacyMock ? "旧形式の模擬位置情報設定：ON" : "旧形式の模擬位置情報設定：OFF または取得不可";
        developerText.setText("開発者向けオプション： " + onOff(dev)
                + "\nUSBデバッグ： " + onOff(adb)
                + "\n" + mockText
                + "\nAndroid " + Build.VERSION.RELEASE + " / API " + Build.VERSION.SDK_INT
                + "\n※新しいAndroidでは選択中の模擬位置情報アプリ名を一般アプリから取得できない場合があります。");
        developerText.setTextColor((dev || adb || legacyMock) ? AMBER : INK);
    }

    private boolean readGlobalSetting(String key) {
        try { return Settings.Global.getInt(getContentResolver(), key, 0) == 1; }
        catch (RuntimeException ex) { return false; }
    }

    private boolean readSecureSetting(String key) {
        try { return Settings.Secure.getInt(getContentResolver(), key, 0) == 1; }
        catch (RuntimeException ex) { return false; }
    }

    private void refreshLocationStatus() {
        boolean gps = false, network = false;
        try {
            gps = locationManager != null && locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER);
            network = locationManager != null && locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (RuntimeException ignored) { }
        String permission;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED)
            permission = "正確な位置情報の権限：許可";
        else if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED)
            permission = "おおよその位置情報の権限：許可";
        else permission = "位置情報の権限：未許可";
        locationText.setText(permission + "\nGPSプロバイダー：" + onOff(gps)
                + "　ネットワークプロバイダー：" + onOff(network));
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestAndStartMonitoring() {
        userWantsMonitoring = true;
        if (!hasLocationPermission()) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
            return;
        }
        startLocationUpdates();
    }

    private void startLocationUpdates() {
        if (monitoring || !hasLocationPermission() || locationManager == null) return;
        int count = 0;
        try {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    && locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 2000L, 0f, this);
                count++;
                Location cached = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (cached != null) onLocationChanged(cached);
            }
        } catch (SecurityException | IllegalArgumentException ignored) { }
        try {
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 3000L, 0f, this);
                count++;
                Location cached = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (cached != null) onLocationChanged(cached);
            }
        } catch (SecurityException | IllegalArgumentException ignored) { }

        monitoring = count > 0;
        if (monitoring) {
            addLog("位置情報の測定を開始");
            updatePositionText("測定中：位置情報の更新を待っています");
        } else {
            updatePositionText("測定できません。位置情報をONにし、権限を確認してください。");
            toast("利用可能な位置情報プロバイダーがありません");
        }
        refreshLocationStatus();
    }

    private void stopLocationUpdates() {
        if (locationManager != null && monitoring) {
            try { locationManager.removeUpdates(this); } catch (SecurityException ignored) { }
        }
        monitoring = false;
    }

    @Override public void onLocationChanged(Location location) {
        if (location == null) return;
        latestLocation = new Location(location);
        ArrayList<String> current = new ArrayList<>();
        int score = 0;
        boolean mock = location.isFromMockProvider();
        if (mock) { current.add("OSの位置情報に模擬プロバイダーフラグがあります"); score += 70; }

        float accuracy = location.hasAccuracy() ? location.getAccuracy() : -1f;
        if (accuracy < 0f) { current.add("測位精度情報がありません"); score += 5; }
        else if (accuracy > 250f) { current.add("測位精度が非常に低い（" + Math.round(accuracy) + "m）"); score += 15; }
        else if (accuracy > 100f) { current.add("測位精度が低め（" + Math.round(accuracy) + "m）"); score += 8; }

        long ageMs = Math.max(0L, System.currentTimeMillis() - location.getTime());
        if (ageMs > 60000L) { current.add("位置情報が古い（約" + (ageMs / 1000L) + "秒前）"); score += 10; }

        double speed = -1.0;
        if (previousLocation != null) {
            long p = previousLocation.getElapsedRealtimeNanos();
            long c = location.getElapsedRealtimeNanos();
            double dt = (p > 0 && c > p) ? (c - p) / 1_000_000_000.0
                    : (location.getTime() > previousLocation.getTime()
                    ? (location.getTime() - previousLocation.getTime()) / 1000.0 : -1.0);
            if (dt > 0.0) {
                double distance = previousLocation.distanceTo(location);
                speed = (distance / dt) * 3.6;
                if (speed > 1000.0) {
                    current.add(String.format(Locale.US, "移動速度が極端に高い（%.0f km/h）", speed));
                    score += 35;
                } else if (speed > 300.0) {
                    current.add(String.format(Locale.US, "移動速度が高い（%.0f km/h）", speed));
                    score += 15;
                }
                if (distance > 1000.0 && dt <= 5.0) {
                    current.add(String.format(Locale.US, "短時間の大きな座標ジャンプ（%.0f m / %.1f 秒）", distance, dt));
                    score += 25;
                }
            }
        }

        findings.clear();
        findings.addAll(current);
        riskScore = Math.min(100, score);
        String provider = location.getProvider() == null ? "unknown" : location.getProvider();
        positionText.setText(String.format(Locale.US,
                "緯度：%.6f\n経度：%.6f\n精度：%s\n速度：%s\nプロバイダー：%s\nMockフラグ：%s",
                location.getLatitude(), location.getLongitude(),
                accuracy >= 0 ? Math.round(accuracy) + " m" : "不明",
                speed >= 0 ? String.format(Locale.US, "%.1f km/h", speed) : "計算待ち",
                provider, mock ? "あり" : "なし"));
        previousLocation = new Location(location);
        addLog("測位更新：" + provider + " / Mock=" + (mock ? "YES" : "NO")
                + " / 精度=" + (accuracy >= 0 ? Math.round(accuracy) + "m" : "不明"));
        refreshAnalysis();
        refreshLogs();
    }

    private void updatePositionText(String text) {
        if (positionText != null) positionText.setText(text);
    }

    private void refreshAnalysis() {
        if (analysisText == null) return;
        if (latestLocation == null) {
            analysisText.setText("測定開始後に、Mockフラグ・精度・速度・座標ジャンプを分析します。");
            return;
        }
        String status = riskScore >= 70 ? "要確認（強い検知シグナルあり）"
                : riskScore >= 25 ? "注意（異常の可能性）" : "大きな異常シグナルなし";
        int color = riskScore >= 70 ? RED : riskScore >= 25 ? AMBER : GREEN;
        StringBuilder out = new StringBuilder();
        out.append("異常スコア：").append(riskScore).append(" / 100\n判定：").append(status).append("\n\n");
        if (findings.isEmpty()) out.append("現在のサンプルに明確な異常シグナルはありません。");
        else for (String f : findings) out.append("・").append(f).append("\n");
        out.append("\n※スコアは診断用の目安です。偽装の有無を確定するものではありません。");
        analysisText.setText(out.toString());
        analysisText.setTextColor(color);
    }

    private void refreshNetwork() {
        StringBuilder out = new StringBuilder();
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        boolean vpn = false, internet = false;
        String transport = "不明";
        try {
            Network active = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
            if (caps != null) {
                vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
                internet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transport = "Wi-Fi";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transport = "モバイル通信";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transport = "Ethernet";
                else if (vpn) transport = "VPN";
                else transport = "その他";
            }
        } catch (RuntimeException ignored) { }

        boolean proxy = false;
        String proxyHost = "";
        try {
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                ProxyInfo info = cm.getDefaultProxy();
                if (info != null && info.getHost() != null && !info.getHost().trim().isEmpty()) {
                    proxy = true;
                    proxyHost = info.getHost();
                }
            }
        } catch (RuntimeException ignored) { }
        if (!proxy) {
            String host = System.getProperty("https.proxyHost");
            if (host == null || host.trim().isEmpty()) host = System.getProperty("http.proxyHost");
            if (host != null && !host.trim().isEmpty()) { proxy = true; proxyHost = host; }
        }

        out.append("接続方式：").append(transport)
                .append("\nインターネット接続フラグ：").append(onOff(internet))
                .append("\nVPNトランスポート：").append(onOff(vpn))
                .append("\nシステムプロキシ：").append(proxy ? "設定あり (" + proxyHost + ")" : "検出されず")
                .append("\n端末のローカルIPv4：").append(getLocalIpv4())
                .append("\n※ローカルIPとVPN状態の表示です。外部向けIPや出口ノードを照会していません。");
        networkText.setText(out.toString());
        networkText.setTextColor(vpn || proxy ? AMBER : INK);
    }

    private String getLocalIpv4() {
        ArrayList<String> addresses = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces != null) while (interfaces.hasMoreElements()) {
                NetworkInterface nif = interfaces.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                Enumeration<InetAddress> ips = nif.getInetAddresses();
                while (ips.hasMoreElements()) {
                    InetAddress ip = ips.nextElement();
                    if (ip instanceof Inet4Address && !ip.isLoopbackAddress() && !ip.isLinkLocalAddress())
                        addresses.add(ip.getHostAddress());
                }
            }
        } catch (Exception ignored) { }
        Collections.sort(addresses);
        if (addresses.isEmpty()) return "取得できません";
        StringBuilder result = new StringBuilder();
        for (String a : addresses) { if (result.length() > 0) result.append(", "); result.append(a); }
        return result.toString();
    }

    private void refreshLogs() {
        if (logText == null) return;
        if (logs.isEmpty()) { logText.setText("ログはここに表示されます。"); return; }
        StringBuilder out = new StringBuilder();
        for (String line : logs) out.append("• ").append(line).append("\n");
        logText.setText(out.toString());
    }

    private void addLog(String value) {
        String time = new java.text.SimpleDateFormat("HH:mm:ss", Locale.JAPAN).format(new java.util.Date());
        logs.add(0, time + "  " + value);
        while (logs.size() > 30) logs.remove(logs.size() - 1);
    }

    private void shareReport() {
        String report = "Android Integrity Lab v1.0.0\n"
                + "端末: " + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                + "Android: " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\n\n"
                + "開発者設定:\n" + developerText.getText() + "\n\n"
                + "位置情報:\n" + locationText.getText() + "\n" + positionText.getText() + "\n\n"
                + "ネットワーク:\n" + networkText.getText() + "\n\n"
                + "異常分析:\n" + analysisText.getText() + "\n\n"
                + "ログ:\n" + logText.getText();
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType("text/plain");
        intent.putExtra(Intent.EXTRA_SUBJECT, "Android Integrity Lab 検査レポート");
        intent.putExtra(Intent.EXTRA_TEXT, report);
        startActivity(Intent.createChooser(intent, "検査レポートを共有"));
    }

    private void openSettings(String action) {
        try { startActivity(new Intent(action)); }
        catch (Exception ex) { toast("この端末では設定画面を開けません"); }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == REQ_LOCATION) {
            boolean granted = false;
            for (int result : results) if (result == PackageManager.PERMISSION_GRANTED) granted = true;
            refreshLocationStatus();
            if (granted) startLocationUpdates();
            else { userWantsMonitoring = false; toast("位置情報の権限が許可されていません"); }
        }
    }

    @Override public void onProviderEnabled(String provider) { refreshLocationStatus(); }
    @Override public void onProviderDisabled(String provider) { refreshLocationStatus(); }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { refreshLocationStatus(); }

    private LinearLayout card() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(15), dp(14), dp(15), dp(14));
        box.setBackground(roundRect(Color.WHITE, 16, Color.rgb(229, 234, 242)));
        return box;
    }

    private LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        return r;
    }

    private void addButton(LinearLayout parent, String text, int color, View.OnClickListener listener) {
        Button b = button(text, color);
        b.setOnClickListener(listener);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, dp(46), 1);
        p.leftMargin = parent.getChildCount() == 0 ? 0 : dp(7);
        parent.addView(b, p);
    }

    private Button button(String text, int color) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(12);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTypeface(null, Typeface.BOLD);
        b.setBackground(roundRect(color, 12, color));
        return b;
    }

    private TextView label(String text, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(null, Typeface.BOLD);
        t.setLineSpacing(dp(3), 1f);
        return t;
    }

    private void space(LinearLayout parent, int height) {
        parent.addView(new View(this), new LinearLayout.LayoutParams(-1, dp(height)));
    }

    private void addTop(LinearLayout parent, View child, int margin) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.topMargin = dp(margin);
        parent.addView(child, p);
    }

    private GradientDrawable roundRect(int color, int radius, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        d.setStroke(dp(1), stroke);
        return d;
    }

    private String onOff(boolean value) { return value ? "ON" : "OFF / 不明"; }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }
}
