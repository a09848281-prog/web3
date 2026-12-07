# Remote Camera Web3 3.1

Androidスマートフォンをカメラにし、iPad / PC のWeb・PWAから遠隔監視する個人用・小規模運用向けプロジェクトです。旧 `web2` は変更せず、参照用として保持しています。

> **開発状態:** 3.1の修正を開発ブランチへ反映中。GitHub ActionsでWebテストとAndroid APKビルドを検証中です。CI成功だけでは実機のカメラ・音声・別ネットワーク接続を保証しません。

## 構成

- Android: Kotlin APK + Foreground Service（Galaxy A22 5G / Android 13を主な試験端末とする）
- Viewer: HTML / CSS / JavaScript、レスポンシブWeb・PWA
- Pairing: QRコードまたは8桁コード、1回限り、10分有効
- Signalling: Ably Pub/Sub。GASが5分有効のJWTを発行
- Media: WebRTC + trickle ICE + STUN。必要ならGAS経由でTURN設定を配布
- Connected controls: WebRTC DataChannel
- Management: Google Apps Script + Google Sheets（管理メタデータのみ）
- Hosting / build: GitHub Pages / GitHub Actions

## 機能

ライブ映像、画質・FPS・通信量モード、カメラ切替、ライト、ズーム、双方向音声、PTT・送話ロック、音量・マイク調整、動体検知と履歴、位置情報・地図・履歴、端末診断、通信量・RTC統計、自動再接続、接続予約、ブックマークレット、最大3ビューアーをサポートする設計です。実端末・ブラウザーごとの対応可否は必ず試験してください。

## 通信とセキュリティ

- Ablyはシグナリングのみ。動画・音声そのものはAblyやGASへ送信しません。
- 映像・音声・静止画データをGoogle Sheetsへ保存しません。
- Ably API Keyの秘密部分はApps Script Script Propertiesの `ABLY_API_KEY` のみに置きます。
- TURNを使う場合、TURN共有秘密は `TURN_SHARED_SECRET` に保存し、GASが短命のcoturn REST資格情報を生成します。共有秘密をWeb、APK、GitHubへ置きません。
- TURN未設定時はSTUN直結です。NAT / ファイアウォール次第で接続できない環境があり、全ネットワークでの接続を保証しません。
- Firebase / FCM、独自VPS、Socket.IOサーバーは使いません。

## セットアップ

1. [セットアップ手順](docs/SETUP.md)
2. [通信プロトコル](docs/PROTOCOL.md)
3. [実装計画](docs/IMPLEMENTATION-PLAN.md)
4. [3.1不具合・リスク監査](docs/BUG-AUDIT-3.1.md)

公開設定の `config.json` にはGASの `/exec` URLなど公開してよい値だけを入れます。Ably API Secret、TURN共有秘密、端末秘密、controllerTokenは絶対にコミットしないでください。

## ブランチ方針

- 開発: `feature/v3.0-ably-qr-p2p`
- 統合: `main`
- 旧 `web2` repoは参照専用。変更しません。
- 実機で確認する前にmainへ統合・正式配布しないでください。
