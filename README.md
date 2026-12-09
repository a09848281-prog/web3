# Remote Camera Web3 3.8.0 Preview

Androidスマートフォンをカメラにし、iPad / PCのWeb・PWAから遠隔監視する候補版です。既存の安定版を置き換えず、別ブランチで検証します。

> **状態:** v3.8.0はプレビュー版です。GitHub Actionsの自動テスト・APKビルドが成功しても、iPad Safari / Galaxy A22 5G / 別ネットワークでの実機検証前に商用版として扱わないでください。

## v3.8.0の追加機能

- **YouTubeをPWA内で再生:** 公式YouTube IFrame Player APIを利用し、動画または再生リストの共有URLを読み込めます。PWAから再生・一時停止・停止を操作します。
- **Androidへ音声送信 ON/OFF:** iPadの本体スピーカーから出るYouTube音声を、iPadのマイクで集音し、既存のWebRTC音声トラックを使ってAndroidへ送ります。PWAから送信をON/OFFできます。
- **動画巻き戻し:** Androidから受信した映像トラックをMediaRecorderで10秒ごとに動画化し、直近最大180秒をスライダーで選択して再生できます。静止画履歴ではありません。
- **ローカル保持:** 巻き戻し動画はPWAのメモリ内のみ、最大36MiB。GAS / Ablyへアップロードせず、ページを閉じると消えます。
- **安全制御:** PTTとYouTube音声送信の同時利用を禁止し、YouTubeの一時停止・終了、PWAのバックグラウンド化、RTC切断で音声送信を停止します。

## 音声送信の重要な制限

iPadOS Safariでは、YouTubeのクロスオリジンiframeから音声を直接読み取ってWebRTCへ流す機能は使えません。また、iPad Safariの画面共有APIからシステム音声を取り出す方式も前提にできません。

そのため、v3.8.0は**iPad本体スピーカーの音をマイクで拾う方式**です。周囲の音が混ざることがあり、部屋の反響・音量・マイク位置・端末の音声処理で音質が変化します。イヤホン・ヘッドホンでは音を拾えません。デジタル音声の直接転送や商用放送品質を保証するものではありません。

YouTube側で埋め込み再生が禁止されている動画、地域・年齢・アカウント制限のある動画はPWA内で再生できない場合があります。YouTube公式プレイヤーのUI・広告・再生制限が適用されます。

## 通信構成

- Android: Kotlin APK + Foreground Service
- Viewer: HTML / CSS / JavaScript / PWA
- Pairing / signalling: Ably Pub/Sub
- Connected controls and media: WebRTC DataChannel / WebRTC Media
- Management: Google Apps Script + Google Sheets
- Hosting / build: GitHub Pages / GitHub Actions
- ICE: STUN only。TURN / SFUによる中継はありません。

GASはペアリング・端末管理・権限確認などを担当し、Ablyは接続シグナリングを担当します。接続中のカメラ映像・音声はWebRTCを使います。

## セットアップ

- [セットアップ手順](docs/SETUP.md)
- [20項目の不具合監査と実機試験](docs/BUG-AUDIT-3.8.0.md)
- [通信プロトコル](docs/PROTOCOL.md)

GAS APIは既存のv3.6.2を利用します。今回のPWA / APK機能追加だけでGASコードを変更する必要はありません。

## 商用公開前の必須作業

1. iPad Safari・Android実機で全操作を検証し、長時間運転・回線切替・メモリ・発熱・音質・遅延を測定する。
2. 固定署名鍵を使ったRelease APKを構築し、Debug APKとは別の配布経路を用意する。
3. 脅威モデル、依存ライブラリ、Ably/GAS権限、プライバシーポリシー、利用規約をレビューする。
4. 障害ログ、運用監視、問い合わせ窓口、更新・ロールバック手順を準備する。
5. STUN-only構成のため、NAT・キャリア網・ファイアウォールの組合せによって接続失敗があり得ることを明記する。

このブランチは商用品質を目指す候補版であり、商用認証・全端末互換性・無停止運用を保証する完成品ではありません。
