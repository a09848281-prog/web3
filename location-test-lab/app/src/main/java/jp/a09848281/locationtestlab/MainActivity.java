package jp.a09848281.locationtestlab;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/**
 * Local-only coordinate preview. This app does not inject mock GPS data,
 * change Android's device location, or alter the location seen by other apps.
 */
public class MainActivity extends Activity {
    private static final int PAGE = Color.rgb(244, 247, 252);
    private static final int INK = Color.rgb(23, 32, 51);
    private static final int BLUE = Color.rgb(37, 99, 235);
    private static final int MUTED = Color.rgb(102, 112, 133);

    private EditText latitudeInput;
    private EditText longitudeInput;
    private TextView coordinatePreview;
    private TextView stateText;
    private boolean running;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(PAGE);
        getWindow().setNavigationBarColor(PAGE);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                        | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        setContentView(createScreen());
        refreshPreview();
    }

    private View createScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(PAGE);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(20), dp(20), dp(20), dp(28));
        scroll.addView(page, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView title = label("位置テストラボ", 25, INK, true);
        page.addView(title);
        TextView subtitle = label("LOCATION TEST LAB  ·  v1.0.0", 11, MUTED, true);
        page.addView(subtitle);
        space(page, 18);

        LinearLayout notice = card();
        TextView noticeTitle = label("このアプリについて", 15, BLUE, true);
        notice.addView(noticeTitle);
        TextView noticeBody = label(
                "選んだ座標を、このアプリ内で確認するためのテストツールです。"
                        + "\nAndroid本体やwhooなど、ほかのアプリの現在地は変更しません。",
                13, INK, false);
        noticeBody.setLineSpacing(dp(4), 1f);
        addTop(notice, noticeBody, 8);
        page.addView(notice);
        space(page, 16);

        TextView section = label("地点を選択", 17, INK, true);
        page.addView(section);
        space(page, 8);

        LinearLayout presets = new LinearLayout(this);
        presets.setOrientation(LinearLayout.HORIZONTAL);
        presets.addView(smallPreset("東京", 35.681236, 139.767125),
                new LinearLayout.LayoutParams(0, dp(44), 1));
        presets.addView(smallPreset("大阪", 34.702485, 135.495951),
                spacedWeight());
        presets.addView(smallPreset("札幌", 43.061771, 141.354451),
                spacedWeight());
        page.addView(presets);
        space(page, 8);

        LinearLayout presets2 = new LinearLayout(this);
        presets2.setOrientation(LinearLayout.HORIZONTAL);
        presets2.addView(smallPreset("福岡", 33.590355, 130.401716),
                new LinearLayout.LayoutParams(0, dp(44), 1));
        presets2.addView(smallPreset("名古屋", 35.170915, 136.881537),
                spacedWeight());
        presets2.addView(smallPreset("那覇", 26.212401, 127.680932),
                spacedWeight());
        page.addView(presets2);
        space(page, 14);

        latitudeInput = input("35.681236");
        longitudeInput = input("139.767125");
        page.addView(label("緯度（-90 ～ 90）", 13, MUTED, true));
        addTop(page, latitudeInput, 6);
        space(page, 10);
        page.addView(label("経度（-180 ～ 180）", 13, MUTED, true));
        addTop(page, longitudeInput, 6);
        space(page, 14);

        Button previewButton = actionButton("座標をプレビュー", BLUE);
        previewButton.setOnClickListener(v -> refreshPreview());
        page.addView(previewButton);
        space(page, 14);

        LinearLayout mapCard = card();
        mapCard.addView(label("選択中の地点", 13, MUTED, true));
        coordinatePreview = label("東京", 20, INK, true);
        addTop(mapCard, coordinatePreview, 8);
        TextView mapHint = label("地図アプリで実際の場所を確認できます", 12, MUTED, false);
        addTop(mapCard, mapHint, 4);
        page.addView(mapCard);
        space(page, 14);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        Button copyButton = actionButton("座標をコピー", BLUE);
        copyButton.setOnClickListener(v -> copyCoordinates());
        actions.addView(copyButton, new LinearLayout.LayoutParams(0, dp(48), 1));
        Button mapButton = actionButton("地図で開く", Color.rgb(16, 137, 87));
        mapButton.setOnClickListener(v -> openMap());
        LinearLayout.LayoutParams mapParams = new LinearLayout.LayoutParams(0, dp(48), 1);
        mapParams.leftMargin = dp(8);
        actions.addView(mapButton, mapParams);
        page.addView(actions);
        space(page, 16);

        LinearLayout simulator = card();
        simulator.addView(label("アプリ内シミュレーション", 15, INK, true));
        stateText = label("停止中", 13, MUTED, true);
        addTop(simulator, stateText, 8);
        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        Button start = actionButton("開始", BLUE);
        start.setOnClickListener(v -> {
            if (readCoordinates()) {
                running = true;
                stateText.setText("実行中（この画面内のみ）");
                stateText.setTextColor(Color.rgb(16, 137, 87));
            }
        });
        controls.addView(start, new LinearLayout.LayoutParams(0, dp(46), 1));
        Button stop = actionButton("停止", Color.rgb(95, 104, 120));
        stop.setOnClickListener(v -> {
            running = false;
            stateText.setText("停止中");
            stateText.setTextColor(MUTED);
        });
        LinearLayout.LayoutParams stopParams = new LinearLayout.LayoutParams(0, dp(46), 1);
        stopParams.leftMargin = dp(8);
        controls.addView(stop, stopParams);
        addTop(simulator, controls, 10);
        page.addView(simulator);
        space(page, 14);

        TextView footer = label(
                "プライバシー：位置情報権限・通信権限は使用しません。"
                        + "\n入力した座標は端末外へ送信されません。",
                11, MUTED, false);
        footer.setLineSpacing(dp(3), 1f);
        page.addView(footer);
        return scroll;
    }

    private EditText input(String value) {
        EditText edit = new EditText(this);
        edit.setSingleLine(true);
        edit.setText(value);
        edit.setTextSize(16);
        edit.setTextColor(INK);
        edit.setSelectAllOnFocus(false);
        edit.setInputType(InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_DECIMAL
                | InputType.TYPE_NUMBER_FLAG_SIGNED);
        edit.setPadding(dp(14), 0, dp(14), 0);
        edit.setBackground(roundRect(Color.WHITE, 12, Color.rgb(220, 226, 236)));
        return edit;
    }

    private Button smallPreset(String name, double lat, double lon) {
        Button button = new Button(this);
        button.setText(name);
        button.setTextSize(12);
        button.setAllCaps(false);
        button.setTextColor(BLUE);
        button.setBackground(roundRect(Color.WHITE, 10, Color.rgb(220, 226, 236)));
        button.setOnClickListener(v -> {
            latitudeInput.setText(String.format(Locale.US, "%.6f", lat));
            longitudeInput.setText(String.format(Locale.US, "%.6f", lon));
            refreshPreview();
        });
        return button;
    }

    private Button actionButton(String title, int color) {
        Button button = new Button(this);
        button.setText(title);
        button.setTextSize(13);
        button.setAllCaps(false);
        button.setTextColor(Color.WHITE);
        button.setBackground(roundRect(color, 12, color));
        return button;
    }

    private LinearLayout card() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(16), dp(14), dp(16), dp(14));
        box.setBackground(roundRect(Color.WHITE, 16, Color.rgb(232, 236, 244)));
        return box;
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        if (bold) text.setTypeface(null, android.graphics.Typeface.BOLD);
        return text;
    }

    private void refreshPreview() {
        if (readCoordinates()) {
            coordinatePreview.setText(String.format(Locale.US,
                    "緯度  %.6f\n経度  %.6f",
                    readLat(), readLon()));
        }
    }

    private boolean readCoordinates() {
        try {
            double lat = readLat();
            double lon = readLon();
            if (Double.isNaN(lat) || Double.isInfinite(lat)
                    || Double.isNaN(lon) || Double.isInfinite(lon)
                    || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
                throw new IllegalArgumentException();
            }
            return true;
        } catch (RuntimeException ex) {
            Toast.makeText(this, "緯度・経度を正しく入力してください", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    private double readLat() {
        return Double.parseDouble(latitudeInput.getText().toString().trim());
    }

    private double readLon() {
        return Double.parseDouble(longitudeInput.getText().toString().trim());
    }

    private void copyCoordinates() {
        if (!readCoordinates()) return;
        String value = String.format(Locale.US, "%.6f, %.6f", readLat(), readLon());
        ClipboardManager clipboard =
                (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("coordinates", value));
        Toast.makeText(this, "座標をコピーしました", Toast.LENGTH_SHORT).show();
    }

    private void openMap() {
        if (!readCoordinates()) return;
        String lat = String.format(Locale.US, "%.6f", readLat());
        String lon = String.format(Locale.US, "%.6f", readLon());
        Uri uri = Uri.parse("geo:" + lat + "," + lon + "?q=" + lat + "," + lon);
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ex) {
            Toast.makeText(this, "地図アプリが見つかりません", Toast.LENGTH_SHORT).show();
        }
    }

    private LinearLayout.LayoutParams spacedWeight() {
        LinearLayout.LayoutParams params =
                new LinearLayout.LayoutParams(0, dp(44), 1);
        params.leftMargin = dp(6);
        return params;
    }

    private void space(LinearLayout parent, int heightDp) {
        View view = new View(this);
        parent.addView(view, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(heightDp)));
    }

    private void addTop(LinearLayout parent, View child, int marginDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(marginDp);
        parent.addView(child, params);
    }

    private android.graphics.drawable.GradientDrawable roundRect(
            int color, int radiusDp, int strokeColor) {
        android.graphics.drawable.GradientDrawable drawable =
                new android.graphics.drawable.GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        drawable.setStroke(dp(1), strokeColor);
        return drawable;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
