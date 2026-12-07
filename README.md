# Remote Camera Web3 3.2

Androidスマートフォンをカメラにし、iPad / PC のWeb・PWAから遠隔監視するサービス基盤です。旧 `web2` は変更せず参照用として保持しています。

> **開発状態:** 3.2のコード変更・自動テスト・APKビルドを確認する段階です。CI成功は実機での映像・音声・別ネットワーク接続を保証するものではありません。

## アーキテクチャ

- Android: Kotlin APK + Foreground Service
- Viewer: HTML / CSS / JavaScript、レスポンシブWeb・PWA
- Pairing: QRコードまたは8桁コード。1回限り、10分有効
- Realtime signalling / idle commands: Ably Pub/Sub（WebSocket系のリアルタイム通信）
- Connected controls: WebRTC DataChannel
- Media: WebRTC + trickle ICE。STUNを使用し、任意TURNを設定可能
- Management: Google Apps Script + Google Sheets（登録・認証・設定・履歴などの管理メタデータ）
- Hosting / build: GitHub Pages / GitHub Actions

## 通信の役割

1. **GAS** は初回登録、ペアリング、Ably短命JWT、設定・位置履歴などの管理を担当します。
2. **Ably** はWebSocket系のリアルタイム経路です。接続前の命令、接続要求、SDP / ICE、命令応答を運びます。通常のWeb操作をGASのCommands表へ逐次登録する方式は使いません。
3. **WebRTC DataChannel** は映像接続後の高頻度コントロールとテレメトリに使います。
4. AndroidはDataChannelが開いていない間、登録状態・設定・失効を確認するためGASへ低頻度（標準60秒間隔）で確認します。リアルタイム命令を待つためのGASポーリングではありません。

映像・音声そのものはAblyやGASを通りません。Google Sheetsへメディアを保存しません。

## 機能

ライブ映像、受信映像のネイティブサイズ表示（表示領域に収まらない場合だけ縮小）、画質・FPS・通信量モード、カメラ切替、ライト、ズーム、双方向音声、PTT・送話ロック、音量・マイク調整、動体検知、位置情報・地図・履歴、端末診断、通信量・RTC統計、自動再接続、3ビューアー、ブックマークレットを含みます。

Androidアプリでは開始時刻・終了時刻を `HH:mm:ss` で指定できます。日付をまたぐ予約も扱います。「今すぐ開始」も利用できます。

## セキュリティと通信制限

- Ably API Keyの秘密部分はApps Script Script Propertiesの `ABLY_API_KEY` のみに置きます。
- TURNを使う場合、共有秘密は `TURN_SHARED_SECRET` に保存し、GASが短命のcoturn REST認証情報を生成します。
- TURN未設定時はSTUNによる直接ICE接続です。NAT / ファイアウォール次第で接続できないネットワークがあり、全環境での接続は保証しません。
- Ablyはメディア中継をしません。TURNを設定した場合だけTURNサーバーがメディアを中継します。
- Firebase / FCM、独自VPS、Socket.IOサーバーは使いません。

## セットアップと監査

1. [セットアップ手順](docs/SETUP.md)
2. [通信プロトコル](docs/PROTOCOL.md)
3. [実装計画](docs/IMPLEMENTATION-PLAN.md)
4. [3.2不具合・リスク監査（20項目）](docs/BUG-AUDIT-3.2.md)

公開設定の `config.json` にはGASの `/exec` URLなど公開してよい値だけを入れます。Ably API Secret、TURN共有秘密、端末秘密、controllerTokenはコミットしないでください。

## ブランチ方針

- 開発: `feature/v3.0-ably-qr-p2p`
- 統合: `main`
- 旧 `web2` repoは参照専用。変更しません。
- 実機試験を終える前にmainへ統合・正式配布しないでください。
