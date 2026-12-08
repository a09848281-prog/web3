# Remote Camera Web3 3.5.0 セットアップ

このブランチはDraft PRの検証版です。正式な `main` への統合や商用配布は、実機試験を終えてから行ってください。

## 1. GitHub Pages / PWA

プレビューURL:

`https://a09848281-prog.github.io/web3/`

開発ブランチを直接Pagesで表示する場合は、GitHubの Settings → Pages → Build and deployment で公開元ブランチを確認します。ActionsによるPages公開を使う場合は、ワークフローのデプロイ結果も確認してください。

PWAはHTTPSで公開します。Safari / Chromeで開いてカメラ・マイク権限を許可し、必要に応じてホーム画面へ追加してください。PWA Push通知は提供していません。

## 2. Ably Dashboard

1. Ably Dashboardで対象アプリを開きます。
2. API Keysから専用キーを作成します。
3. Capabilityにはこのアプリが使う `camera:*` チャンネルの必要なPublish / Subscribe権限を設定します。不要なPush権限は付与しません。
4. `keyName:keySecret` 形式のAPI Keyをコピーします。
5. Apps ScriptのScript Propertiesへ `ABLY_API_KEY` として登録します。
6. API SecretをHTML、JavaScript、APK、GitHubへ書き込まないでください。

SDK:
- Web: `@ably/pubsub-device@3.3.0`
- Android: `io.ably.pubsub:device:2.2.0`

GASが端末・コントローラーに限定した5分有効JWTを発行します。クライアントへAPI Key Secretを渡さないでください。

## 3. Google Sheets / Apps Script

1. Google Sheetsで管理用スプレッドシートを作成します。
2. 拡張機能 → Apps Scriptを開きます。
3. このブランチの `gas/Code.gs` を貼り付けて保存します。
4. プロジェクト設定 → スクリプト プロパティで `ABLY_API_KEY` を登録します。既存DBの `DB_SPREADSHEET_ID` は保持してください。
5. 既存のシート構成を使う場合、最初に `setupDatabase()` を実行して不足シートを確認します。
6. デプロイ → デプロイを管理 → 編集（鉛筆）→ バージョンを「新バージョン」にしてデプロイします。
7. 既存Webと同じGAS `/exec` URLを保ちます。URLを変更した場合は `config.json` とAPK内設定も一致させてください。
8. `/exec` のヘルスチェックで `ok: true`、`version: "3.5.0"`、`databaseReady: true`、`missingSheets: []`、`schemaErrors: []` を確認します。
9. GASコードを更新したら、必ず新しいバージョンとして再デプロイします。

## 4. Android APK

GitHub Actionsの `Web3 validation and Pages deployment` ワークフローでAndroid Buildが成功すると、`remote-camera-web3-debug-apk` Artifactが作成されます。

1. Actions → 対象ブランチの最新実行を開きます。
2. Android Buildが緑のチェックで成功していることを確認します。
3. ArtifactsからDebug APKをダウンロードします。
4. Androidへ転送してインストールします。
5. 初回はカメラ・マイク権限を許可してください。通知権限も許可し、位置情報は必要な場合だけ許可します。
6. APKのペアリング画面でコードの有効期限を選びます（10分 / 1時間 / 24時間 / 無制限）。無制限は時間失効しない代わりに、コードを共有した相手がいつでも先に使えるため慎重に扱ってください。
7. QRコードまたは8桁コードでPWAとペアリングします。

Debug APKはActions実行ごとに署名が変わる場合があります。上書きインストール時に署名エラーが出ても、すぐに旧アプリを削除しないでください。削除するとアプリ内の端末秘密情報が失われる可能性があります。正式な更新APKは固定の署名鍵をGitHub Secretsで管理するReleaseビルドへ切り替えてください。

## 5. 実機動作確認

1. Androidで監視待機を開始し、QRまたは8桁コードでペアリングします。Android画面が「ペアリング済み・接続待ち」と表示することを確認します。
2. 同じWi-Fi内で映像・双方向音声・PTT・カメラ切替・ライトを試します。
3. WebからAndroidスピーカーへ話し、スライダーを動かして音量が変わることを確認します。
4. iPad / PC側の映像がカメラ本来の比率のまま表示され、映像が切り取られないことを確認します。
5. Android画面をロックし、生体認証後に映像が復旧するか確認します。
6. Webでペアリング後、Android側の表示がすぐ「ペアリング済み」に変わるか確認します。
7. 無制限コードが時間経過で勝手に更新されず、使用後・再発行後は古いコードで再ペアリングできないことを確認します。
8. Wi-Fi → モバイル通信 → Wi-Fiへ切り替え、RTCが自動再接続するか確認します。
9. APKを接続中に何度か開閉し、Foreground ServiceとRTCセッションが維持されるか確認します。
10. 通知欄の「監視を停止」を押し、カメラ・マイク・Ably接続が停止することを確認します。

## ネットワーク注意

このバージョンはTURN / SFUを使いません。Ablyはシグナリングのみで映像・音声を中継しません。STUNで直接ICE接続できないNAT・キャリア網の組合せでは接続できない場合があります。

CIが緑でも、Galaxy A22 / Android 13、iPad Safari、モバイル回線の実機試験を省略しないでください。


## v3.6.0 update

1. In Apps Script, replace `Code.gs` with the v3.6.0 file from the repository.
2. Run `setupDatabase()` once. It adds the `controllerName` column to the existing `Controllers` sheet without deleting rows.
3. Deploy → Manage deployments → Edit → New version → Deploy. Keep the same /exec URL.
4. Confirm the health endpoint reports version `3.6.0` and `databaseReady: true`.
5. Use v3.6.0 Web/PWA and APK together only after GAS has been updated.
