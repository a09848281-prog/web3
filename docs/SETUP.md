# Remote Camera Web3 3.4 セットアップ

## 1. GitHub Pages / PWA

プレビューURL:

`https://a09848281-prog.github.io/web3/`

開発ブランチを直接Pagesで表示する間は、GitHubの Settings → Pages → Build and deployment で現在の公開方式に合わせてBranchを指定します。正式運用前にPRをレビューし、実機確認後にmainへ統合してください。

PWAはHTTPSで公開されます。ホーム画面に追加するとアプリとして起動できます。3.4ではWeb Push通知機能は搭載していません。

## 2. Ably Dashboard

### API Key

1. Ably Dashboardで対象アプリを開きます。
2. API Keysから専用キーを作成します。
3. API Key capabilityには `camera:*` の必要なpublish権限を設定します。Push用の `push-subscribe` 権限は不要です。クライアントJWTはGASコードでデバイス・コントローラー単位に限定します。
4. `keyName:keySecret` 形式の値をコピーします。
5. Apps ScriptのScript Propertiesへ `ABLY_API_KEY` として登録します。
6. API SecretをHTML、JavaScript、APK、GitHubへ書き込まないでください。

Web SDK: `@ably/pubsub-device@3.3.0`
Android SDK: `io.ably.pubsub:device:2.2.0`

GASが端末・コントローラーに限定した5分有効JWTを発行します。

## 3. Google Sheets / Apps Script

1. Google Sheetsで管理用スプレッドシートを作成します。
2. 拡張機能 → Apps Scriptを開きます。
3. このリポジトリの `gas/Code.gs` を貼り付けて保存します。
4. プロジェクト設定 → スクリプト プロパティで `ABLY_API_KEY` を登録します。
5. 関数一覧から `setupDatabase` を実行し、権限を許可します。
6. デプロイ → 新しいデプロイ → ウェブアプリを選択します。
7. 実行ユーザーは自分、アクセスできるユーザーは利用条件に合わせて設定し、デプロイします。
8. 表示された `/exec` URLをGitHubの `config.json` に設定します。
9. URLを開き、`ok: true`、`databaseReady: true`、`missingSheets: []`、`schemaErrors: []` を確認します。
10. GASコードを更新した後は、デプロイの管理から新しいバージョンを反映してください。

Ably API Key secretはScript Propertiesに保持します。API Key secretをPWAやAPKへ含めないでください。

## 4. Android APK

GitHub Actionsの `Web3 validation and Pages deployment` ワークフローでAndroid Buildが成功すると、`remote-camera-web3-debug-apk` Artifactが作成されます。

1. Actions → 最新の対象ブランチの実行を開きます。
2. ArtifactsからDebug APKをダウンロードします。
3. Androidへ転送してインストールします。
4. 初回はカメラ・マイクの権限を許可してください。Android 13以降ではForeground Service通知の許可も必要です。位置情報は任意です。
5. 「待機を開始（終了時間なし）」なら予約不要です。時刻予約は開始・終了欄をタップして時刻ピッカーから選びます。
6. ペアリングコードまたはQRコードをPWAで読み込みます。

Debug APKは毎回のActions実行で署名が変わる場合があります。既存APKへ上書きできない署名エラーが表示されても、すぐに旧アプリを削除しないでください。削除するとアプリ内の端末秘密情報が失われる可能性があります。正式な更新用APKは固定の署名鍵をGitHub Secretsで管理するReleaseビルドに切り替えてください。

## 5. 動作確認順

1. Androidで監視待機を開始し、QRまたは8桁コードでペアリングします。
2. 同じWi-Fi内で映像・音声・PTT・カメラ切替・ライトを確認します。
3. RTC接続後、PWA操作がDataChannel ACKで返ることを確認します。
4. PWAの動体検知を有効にし、映像表示中のローカル検知を試します。
5. 全画面表示後、画面内の「通常表示に戻る」で戻れることを確認します。
6. Android通知欄の「監視を停止」を押し、カメラ・マイク・Ably接続が停止することを確認します。
7. Wi-Fiとモバイル通信など、別ネットワーク間で接続試験を行います。

## ネットワーク注意

このバージョンはTURN / SFUを利用しません。Ablyはリアルタイムシグナリングのみでメディアを中継しません。STUNで直接ICE接続できないNAT・キャリア網の組合せでは接続できない場合があります。
