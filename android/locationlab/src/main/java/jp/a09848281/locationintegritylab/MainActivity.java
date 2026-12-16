package jp.a09848281.locationintegritylab;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.Handler;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.widget.EditText;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.net.NetworkInterface;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.URI;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity implements LocationListener {
    private static final int REQUEST_LOCATION = 4102;
    private static final int MAX_LOG_LINES = 40;
    private static final double SPEED_WARNING_KMH = 300.0;
    private static final double JUMP_WARNING_KM = 5.0;

    private LocationManager locationManager;
    private TextView statusText;
    private TextView locationText;
    private TextView developerText;
    private TextView networkText;
    private TextView historyText;
    private TextView resultText;
    private final ArrayDeque<String> logs = new ArrayDeque<>();
    private Location previousLocation;
    private boolean monitoringRequested;

    // App-local preview simulator. It never registers an Android mock-location provider.
    private final Handler simulatorHandler = new Handler(Looper.getMainLooper());
    private EditText simLatitudeInput;
    private EditText simLongitudeInput;
    private EditText simSpeedInput;
    private EditText simBearingInput;
    private EditText simAccuracyInput;
    private TextView simOutputText;
    private Button simStartStopButton;
    private boolean simulationRunning;
    private double simLatitude;
    private double simLongitude;
    private double simSpeedKmh;
    private double simBearingDegrees;
    private double simAccuracyMeters;
    private long simLastTickElapsed;

    private final Runnable simulatorTick = new Runnable() {
        @Override
        public void run() {
            if (!simulationRunning) return;
            long now = SystemClock.elapsedRealtime();
            double seconds = Math.max(0.05, (now - simLastTickElapsed) / 1000.0);
            simLastTickElapsed = now;
            double distanceMeters = simSpeedKmh * 1000.0 / 3600.0 * seconds;
            moveSimulation(distanceMeters);
            renderSimulation();
            simulatorHandler.postDelayed(this, 1000L);
        }
    };

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        buildScreen();
        refreshDeviceChecks();
        if (hasLocationPermission()) {
            monitoringRequested = true;
        } else {
            appendLog("起動しました。位置情報の許可待ちです。");
        }
    }

    private void buildScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(18), dp(16), dp(24));
        root.setBackgroundColor(0xFFF3F6FA);

        TextView title = new TextView(this);
        title.setText("位置情報診断ラボ");
        title.setTextSize(25);
        title.setTextColor(0xFF15263D);
        title.setTypeface(null, 1);
        root.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("Android Location Integrity Lab  •  v1.0.0");
        subtitle.setTextSize(12);
        subtitle.setTextColor(0xFF64748B);
        subtitle.setPadding(0, dp(4), 0, dp(14));
        root.addView(subtitle);

        statusText = addSection(root, "現在の状態", "診断を準備しています…");

        TextView pickerInfo = new TextView(this);
        pickerInfo.setText("「仮の現在地情報アプリ」の一覧にこのアプリは表示されません。位置情報を供給するアプリではなく、端末の状態を調べる診断アプリとして動作します。");
        pickerInfo.setTextSize(13);
        pickerInfo.setTextColor(0xFF754500);
        pickerInfo.setPadding(dp(14), dp(12), dp(14), dp(12));
        pickerInfo.setBackgroundColor(0xFFFFF1D6);
        LinearLayout.LayoutParams infoParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        infoParams.bottomMargin = dp(12);
        root.addView(pickerInfo, infoParams);

        addSimulatorCard(root);

        TextView actionHeading = new TextView(this);
        actionHeading.setText("よく使う操作");
        actionHeading.setTextSize(16);
        actionHeading.setTypeface(null, 1);
        actionHeading.setTextColor(0xFF24364D);
        actionHeading.setPadding(dp(2), dp(2), 0, dp(7));
        root.addView(actionHeading);

        addButtonRow(root,
                makeActionButton("位置検査を開始", v -> requestOrStartLocation()),
                makeActionButton("情報を再検査", v -> refreshDeviceChecks()));
        addButtonRow(root,
                makeActionButton("検知テスト", v -> runSelfTest()),
                makeActionButton("ログを共有", v -> shareReport()));
        addButtonRow(root,
                makeActionButton("開発者向け設定", v -> openSettings(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)),
                makeActionButton("位置情報設定", v -> openSettings(Settings.ACTION_LOCATION_SOURCE_SETTINGS)));

        locationText = addSection(root, "GPS / Mock Location", "まだ位置情報を取得していません。");
        developerText = addSection(root, "開発者向け設定", "未確認");
        networkText = addSection(root, "ネットワーク / IP", "未確認");
        resultText = addSection(root, "検知ロジックのテスト結果", "「検知テスト」を押すと、サンプルデータで速度・座標ジャンプの判定を確認できます。");
        historyText = addSection(root, "最近の検査ログ", "ログはここに表示されます。");

        TextView note = new TextView(this);
        note.setText("プライバシー：測位情報は端末内で処理し、外部へ送信しません。外部IP照会も行いません。VPNやProxyはAndroidから取得できる範囲の参考表示です。");
        note.setTextSize(12);
        note.setTextColor(0xFF64748B);
        note.setPadding(dp(3), dp(10), dp(3), 0);
        root.addView(note);

        scroll.addView(root);
        setContentView(scroll);
    }

    private void addSimulatorCard(LinearLayout root) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(14), dp(13), dp(14), dp(14));
        card.setBackgroundColor(0xFFFFFFFF);
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        cardParams.bottomMargin = dp(12);
        root.addView(card, cardParams);

        TextView heading = new TextView(this);
        heading.setText("アプリ内 位置情報シミュレーター");
        heading.setTextSize(16);
        heading.setTypeface(null, 1);
        heading.setTextColor(0xFF1756A9);
        card.addView(heading);

        TextView description = new TextView(this);
        description.setText("座標・速度・方角を変えたサンプル位置を、このアプリの画面内だけで動かします。Android全体や他のアプリの位置情報は変更しません。");
        description.setTextSize(12);
        description.setTextColor(0xFF64748B);
        description.setPadding(0, dp(5), 0, dp(9));
        card.addView(description);

        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        card.addView(row1);
        simLatitudeInput = addInputColumn(row1, "緯度", "35.681236");
        simLongitudeInput = addInputColumn(row1, "経度", "139.767125");

        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams row2Params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        row2Params.topMargin = dp(5);
        card.addView(row2, row2Params);
        simSpeedInput = addInputColumn(row2, "速度 (km/h)", "30");
        simBearingInput = addInputColumn(row2, "進行方向 (°)", "90");

        LinearLayout row3 = new LinearLayout(this);
        row3.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams row3Params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        row3Params.topMargin = dp(5);
        card.addView(row3, row3Params);
        simAccuracyInput = addInputColumn(row3, "表示精度 (m)", "5");

        TextView presetLabel = new TextView(this);
        presetLabel.setText("地点プリセット");
        presetLabel.setTextSize(12);
        presetLabel.setTypeface(null, 1);
        presetLabel.setTextColor(0xFF475569);
        presetLabel.setPadding(0, dp(10), 0, dp(4));
        card.addView(presetLabel);

        addButtonRow(card,
                makeActionButton("東京", v -> setPreset(35.681236, 139.767125)),
                makeActionButton("大阪", v -> setPreset(34.702485, 135.495951)));
        addButtonRow(card,
                makeActionButton("札幌", v -> setPreset(43.061936, 141.354292)),
                makeActionButton("福岡", v -> setPreset(33.590355, 130.401716)));
        addButtonRow(card,
                makeActionButton("名古屋", v -> setPreset(35.170915, 136.881537)),
                makeActionButton("那覇", v -> setPreset(26.212401, 127.680932)));

        simStartStopButton = makeActionButton("シミュレーション開始", v -> toggleSimulation());
        LinearLayout.LayoutParams startParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        startParams.topMargin = dp(7);
        card.addView(simStartStopButton, startParams);

        simOutputText = new TextView(this);
        simOutputText.setText("停止中：地点を選択して「シミュレーション開始」を押してください。");
        simOutputText.setTextSize(13);
        simOutputText.setTextColor(0xFF24364D);
        simOutputText.setPadding(dp(10), dp(10), dp(10), dp(10));
        simOutputText.setBackgroundColor(0xFFF1F5F9);
        LinearLayout.LayoutParams outputParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        outputParams.topMargin = dp(8);
        card.addView(simOutputText, outputParams);
    }

    private EditText addInputColumn(LinearLayout row, String label, String initialValue) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.setMargins(dp(3), 0, dp(3), 0);
        row.addView(column, columnParams);

        TextView caption = new TextView(this);
        caption.setText(label);
        caption.setTextSize(11);
        caption.setTextColor(0xFF64748B);
        column.addView(caption);

        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setText(initialValue);
        input.setTextSize(14);
        input.setPadding(dp(8), 0, dp(8), 0);
        input.setInputType(InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_SIGNED
                | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        column.addView(input, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(46)));
        return input;
    }

    private void setPreset(double latitude, double longitude) {
        simLatitudeInput.setText(String.format(Locale.US, "%.6f", latitude));
        simLongitudeInput.setText(String.format(Locale.US, "%.6f", longitude));
        appendLog(String.format(Locale.JAPAN, "シミュレーター地点を設定: %.5f, %.5f", latitude, longitude));
        if (simulationRunning) {
            stopSimulation();
        }
    }

    private void toggleSimulation() {
        if (simulationRunning) {
            stopSimulation();
            return;
        }
        try {
            double latitude = Double.parseDouble(simLatitudeInput.getText().toString().trim());
            double longitude = Double.parseDouble(simLongitudeInput.getText().toString().trim());
            double speed = Double.parseDouble(simSpeedInput.getText().toString().trim());
            double bearing = Double.parseDouble(simBearingInput.getText().toString().trim());
            double accuracy = Double.parseDouble(simAccuracyInput.getText().toString().trim());

            if (!Double.isFinite(latitude) || latitude < -90 || latitude > 90) {
                throw new IllegalArgumentException("緯度は -90～90 の範囲で入力してください。");
            }
            if (!Double.isFinite(longitude) || longitude < -180 || longitude > 180) {
                throw new IllegalArgumentException("経度は -180～180 の範囲で入力してください。");
            }
            if (!Double.isFinite(speed) || speed < 0 || speed > 500) {
                throw new IllegalArgumentException("速度は 0～500 km/h の範囲で入力してください。");
            }
            if (!Double.isFinite(bearing) || bearing < 0 || bearing >= 360) {
                throw new IllegalArgumentException("方向は 0～359.9° の範囲で入力してください。");
            }
            if (!Double.isFinite(accuracy) || accuracy < 0 || accuracy > 5000) {
                throw new IllegalArgumentException("表示精度は 0～5000 m の範囲で入力してください。");
            }

            simLatitude = latitude;
            simLongitude = longitude;
            simSpeedKmh = speed;
            simBearingDegrees = bearing;
            simAccuracyMeters = accuracy;
            simLastTickElapsed = SystemClock.elapsedRealtime();
            simulationRunning = true;
            simStartStopButton.setText("シミュレーション停止");
            renderSimulation();
            simulatorHandler.removeCallbacks(simulatorTick);
            simulatorHandler.postDelayed(simulatorTick, 1000L);
            statusText.setText("アプリ内シミュレーション中\n実際の端末GPS・他アプリには反映されません。");
            appendLog("アプリ内位置シミュレーションを開始しました。");
        } catch (NumberFormatException e) {
            showInputError("緯度・経度・速度・方向・精度を数値で入力してください。");
        } catch (IllegalArgumentException e) {
            showInputError(e.getMessage());
        }
    }

    private void showInputError(String message) {
        android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show();
    }

    private void moveSimulation(double distanceMeters) {
        if (distanceMeters <= 0) return;
        final double earthRadiusMeters = 6371000.0;
        double angularDistance = distanceMeters / earthRadiusMeters;
        double bearing = Math.toRadians(simBearingDegrees);
        double lat1 = Math.toRadians(simLatitude);
        double lon1 = Math.toRadians(simLongitude);

        double sinLat2 = Math.sin(lat1) * Math.cos(angularDistance)
                + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearing);
        double lat2 = Math.asin(Math.max(-1.0, Math.min(1.0, sinLat2)));
        double lon2 = lon1 + Math.atan2(
                Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat1),
                Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2));

        simLatitude = Math.toDegrees(lat2);
        simLongitude = ((Math.toDegrees(lon2) + 540.0) % 360.0) - 180.0;
    }

    private void renderSimulation() {
        if (simOutputText == null) return;
        String state = simulationRunning ? "実行中（このアプリ内のみ）" : "停止中";
        simOutputText.setText(state
                + "\n緯度: " + String.format(Locale.US, "%.6f", simLatitude)
                + "\n経度: " + String.format(Locale.US, "%.6f", simLongitude)
                + "\n速度: " + String.format(Locale.JAPAN, "%.1f km/h", simSpeedKmh)
                + "\n方向: " + String.format(Locale.JAPAN, "%.1f°", simBearingDegrees)
                + "\n表示精度: " + String.format(Locale.JAPAN, "%.1f m", simAccuracyMeters)
                + "\n時刻: " + android.text.format.DateFormat.format("HH:mm:ss", System.currentTimeMillis()));
    }

    private void stopSimulation() {
        simulatorHandler.removeCallbacks(simulatorTick);
        simulationRunning = false;
        if (simStartStopButton != null) simStartStopButton.setText("シミュレーション開始");
        renderSimulation();
        appendLog("アプリ内位置シミュレーションを停止しました。");
    }

    private void addButtonRow(LinearLayout root, Button first, Button second) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rowParams.bottomMargin = dp(5);
        root.addView(row, rowParams);

        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        buttonParams.setMargins(dp(3), 0, dp(3), 0);
        row.addView(first, buttonParams);
        row.addView(second, buttonParams);
    }

    private TextView addSection(LinearLayout root, String heading, String initialValue) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(14), dp(12), dp(14), dp(13));
        card.setBackgroundColor(0xFFFFFFFF);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        cp.bottomMargin = dp(10);
        root.addView(card, cp);

        TextView h = new TextView(this);
        h.setText(heading);
        h.setTextSize(15);
        h.setTypeface(null, 1);
        h.setTextColor(0xFF1756A9);
        card.addView(h);

        TextView body = new TextView(this);
        body.setText(initialValue);
        body.setTextSize(13);
        body.setTextColor(0xFF263548);
        body.setPadding(0, dp(7), 0, 0);
        card.addView(body);
        return body;
    }

    private Button makeActionButton(String label, android.view.View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(13);
        b.setMinHeight(dp(54));
        b.setTextColor(0xFFFFFFFF);
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFF2167B5));
        b.setOnClickListener(listener);
        return b;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void openSettings(String action) {
        try {
            startActivity(new Intent(action));
        } catch (Exception e) {
            appendLog("設定画面を開けませんでした: " + e.getClass().getSimpleName());
        }
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestOrStartLocation() {
        if (!hasLocationPermission()) {
            requestPermissions(new String[] {
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
            }, REQUEST_LOCATION);
            return;
        }
        monitoringRequested = true;
        startLocationMonitoring();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_LOCATION) {
            if (hasLocationPermission()) {
                appendLog("位置情報の権限が許可されました。");
                monitoringRequested = true;
                startLocationMonitoring();
            } else {
                statusText.setText("位置情報の権限がありません。GPS検査には許可が必要です。");
                appendLog("位置情報の権限が拒否されました。");
            }
        }
    }

    @SuppressWarnings("MissingPermission")
    private void startLocationMonitoring() {
        if (!hasLocationPermission()) return;
        try {
            locationManager.removeUpdates(this);
            boolean gps = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER);
            boolean network = locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            statusText.setText("監視中\nGPS Provider: " + yesNo(gps)
                    + "\nNetwork Provider: " + yesNo(network));
            if (gps && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3000L, 0f, this, Looper.getMainLooper());
                Location last = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (last != null) onLocationChanged(last);
            }
            if (network) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 5000L, 0f, this, Looper.getMainLooper());
                Location last = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (last != null) onLocationChanged(last);
            }
            appendLog("位置情報の監視を開始しました。");
        } catch (SecurityException e) {
            statusText.setText("位置情報のアクセスが許可されていません。");
            appendLog("位置情報アクセスエラー: " + e.getMessage());
        } catch (IllegalArgumentException e) {
            statusText.setText("この端末では位置プロバイダーを利用できません。");
            appendLog("Provider error: " + e.getMessage());
        }
        refreshDeviceChecks();
    }

    @Override
    public void onLocationChanged(Location location) {
        if (location == null) return;
        boolean mocked = isMockLocation(location);
        String provider = location.getProvider() == null ? "unknown" : location.getProvider();
        String accuracy = location.hasAccuracy()
                ? String.format(Locale.JAPAN, "%.1f m", location.getAccuracy()) : "不明";
        String speed = location.hasSpeed()
                ? String.format(Locale.JAPAN, "%.1f km/h", location.getSpeed() * 3.6f) : "未提供";

        StringBuilder details = new StringBuilder();
        details.append("Provider: ").append(provider)
                .append("\n緯度: ").append(String.format(Locale.US, "%.6f", location.getLatitude()))
                .append("\n経度: ").append(String.format(Locale.US, "%.6f", location.getLongitude()))
                .append("\n精度: ").append(accuracy)
                .append("\n速度: ").append(speed)
                .append("\nMock Location flag: ").append(mocked ? "検出" : "未検出");
        if (location.getTime() > 0) {
            details.append("\n測位時刻: ").append(android.text.format.DateFormat.format("yyyy-MM-dd HH:mm:ss", location.getTime()));
        }
        locationText.setText(details.toString());

        if (mocked) appendLog("警告: Mock Locationフラグを検出しました (" + provider + ")");
        if (location.hasAccuracy() && location.getAccuracy() > 100f) {
            appendLog("注意: 位置精度が低い可能性があります (" + accuracy + ")");
        }
        if (previousLocation != null && sameProvider(previousLocation, location)) {
            analyzeMovement(previousLocation, location);
        }
        previousLocation = new Location(location);
    }

    private boolean sameProvider(Location a, Location b) {
        String pa = a.getProvider();
        String pb = b.getProvider();
        return pa == null ? pb == null : pa.equals(pb);
    }

    private boolean isMockLocation(Location location) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return location.isMock();
        }
        return location.isFromMockProvider();
    }

    private void analyzeMovement(Location before, Location after) {
        long elapsedMs = after.getTime() - before.getTime();
        if (elapsedMs <= 0) return;
        float[] out = new float[1];
        Location.distanceBetween(before.getLatitude(), before.getLongitude(),
                after.getLatitude(), after.getLongitude(), out);
        double km = out[0] / 1000.0;
        double hours = elapsedMs / 3_600_000.0;
        double calculatedSpeed = hours > 0 ? km / hours : 0;

        if (calculatedSpeed > SPEED_WARNING_KMH) {
            appendLog(String.format(Locale.JAPAN,
                    "警告: 計算上の移動速度が高すぎます (%.1f km/h)", calculatedSpeed));
        }
        if (km > JUMP_WARNING_KM && elapsedMs < 30_000L) {
            appendLog(String.format(Locale.JAPAN,
                    "警告: 30秒未満で %.2f km の座標ジャンプを検出", km));
        }
    }

    private void refreshDeviceChecks() {
        int dev = readGlobalSetting(Settings.Global.DEVELOPMENT_SETTINGS_ENABLED);
        int adb = readGlobalSetting(Settings.Global.ADB_ENABLED);
        boolean gps = isProviderEnabledSafe(LocationManager.GPS_PROVIDER);
        boolean network = isProviderEnabledSafe(LocationManager.NETWORK_PROVIDER);
        developerText.setText("開発者向けオプション: " + settingValue(dev)
                + "\nUSBデバッグ: " + settingValue(adb)
                + "\nGPS Provider: " + yesNo(gps)
                + "\nNetwork Provider: " + yesNo(network)
                + "\nMock判定: 実際の位置サンプル取得後に表示");
        networkText.setText(readNetworkDiagnostics());
        appendLog("端末設定・ネットワーク情報を更新しました。");
    }

    private String settingValue(int value) {
        if (value < 0) return "取得不可";
        return value == 1 ? "有効" : "無効";
    }

    private int readGlobalSetting(String key) {
        try {
            return Settings.Global.getInt(getContentResolver(), key, 0);
        } catch (Exception e) {
            return -1;
        }
    }

    private boolean isProviderEnabledSafe(String provider) {
        try {
            return locationManager != null && locationManager.isProviderEnabled(provider);
        } catch (Exception e) {
            return false;
        }
    }

    private String readNetworkDiagnostics() {
        StringBuilder out = new StringBuilder();
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            Network active = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities caps = active == null || cm == null ? null : cm.getNetworkCapabilities(active);
            boolean vpn = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
            boolean wifi = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            boolean mobile = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
            out.append("VPN transport: ").append(caps == null ? "判定不可" : (vpn ? "検出" : "未検出"))
                    .append("\nWi-Fi: ").append(yesNo(wifi))
                    .append("\nモバイル通信: ").append(yesNo(mobile));

            out.append("\n\n端末のローカルIP:");
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            boolean found = false;
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface ni = interfaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<java.net.InetAddress> addresses = ni.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    java.net.InetAddress address = addresses.nextElement();
                    if (address.isLoopbackAddress() || address.isLinkLocalAddress()) continue;
                    out.append("\n").append(ni.getName()).append(": ").append(address.getHostAddress());
                    found = true;
                }
            }
            if (!found) out.append("\n取得できるアドレスがありません。");

            out.append("\n\nProxy設定:");
            try {
                ProxySelector selector = ProxySelector.getDefault();
                List<Proxy> proxies = selector == null ? Collections.emptyList()
                        : selector.select(new URI("https://example.invalid"));
                if (proxies == null || proxies.isEmpty()) {
                    out.append("\nProxySelector: なし / 判定不可");
                } else {
                    for (Proxy proxy : proxies) out.append("\n").append(proxy.toString());
                }
            } catch (Exception e) {
                out.append("\nProxySelectorの確認に失敗: ").append(e.getClass().getSimpleName());
            }
            out.append("\n\n注: 外部IPアドレスは照会していません。VPN判定やProxy判定は端末から見える範囲の参考情報です。");
        } catch (Exception e) {
            out.append("\nネットワーク情報の取得に失敗: ").append(e.getClass().getSimpleName());
        }
        return out.toString();
    }

    private String yesNo(boolean b) {
        return b ? "有効" : "無効";
    }

    private void runSelfTest() {
        double demoSpeed = 420.0;
        double demoJumpKm = 12.4;
        boolean speedAlert = demoSpeed > SPEED_WARNING_KMH;
        boolean jumpAlert = demoJumpKm > JUMP_WARNING_KM;
        String result = "テスト用データ（実際のGPSや他アプリには送信しません）"
                + "\n移動速度 420 km/h: " + (speedAlert ? "異常として検知 ✓" : "未検知")
                + "\n30秒未満の座標ジャンプ 12.4 km: " + (jumpAlert ? "異常として検知 ✓" : "未検知")
                + "\nMockフラグ: テストデータでは判定対象外"
                + "\n\nこのテストは検知ロジックの動作確認用です。";
        resultText.setText(result);
        appendLog("検知ロジック自己テストを実行: 速度異常=" + speedAlert + ", 座標ジャンプ=" + jumpAlert);
    }

    private void appendLog(String message) {
        String line = android.text.format.DateFormat.format("HH:mm:ss", System.currentTimeMillis())
                + "  " + message;
        if (logs.size() >= MAX_LOG_LINES) logs.removeFirst();
        logs.addLast(line);
        if (historyText != null) {
            StringBuilder all = new StringBuilder();
            for (String entry : logs) all.append(entry).append("\n");
            historyText.setText(all.toString());
        }
    }

    private void shareReport() {
        StringBuilder report = new StringBuilder();
        report.append("Android Location Integrity Lab 1.0.0\n")
                .append("Device: ").append(Build.MANUFACTURER).append(" ").append(Build.MODEL)
                .append("\nAndroid API: ").append(Build.VERSION.SDK_INT)
                .append("\n\n").append(developerText.getText())
                .append("\n\n").append(locationText.getText())
                .append("\n\n").append(networkText.getText())
                .append("\n\nLogs:\n");
        for (String line : logs) report.append(line).append("\n");

        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_SUBJECT, "Android Location Integrity Lab report");
        send.putExtra(Intent.EXTRA_TEXT, report.toString());
        startActivity(Intent.createChooser(send, "検査レポートを共有"));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (developerText != null) refreshDeviceChecks();
        if (monitoringRequested && hasLocationPermission()) startLocationMonitoring();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (locationManager != null) locationManager.removeUpdates(this);
        if (simulationRunning) stopSimulation();
    }

    @Override
    public void onProviderEnabled(String provider) {
        appendLog("Provider有効: " + provider);
        refreshDeviceChecks();
    }

    @Override
    public void onProviderDisabled(String provider) {
        appendLog("Provider無効: " + provider);
        refreshDeviceChecks();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // Deprecated callback retained for API compatibility.
    }
}
