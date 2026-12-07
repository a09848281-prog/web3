# Remote Camera Web3 3.3 セットアップ

## 1. GitHub Pages / PWA

プレビューURL:

`https://a09848281-prog.github.io/web3/`

開発ブランチを直接Pagesで表示する間は、GitHubの Settings → Pages → Build and deployment で現在の公開方式に合わせてBranchを指定します。正式運用前にPRをレビューし、実機確認後にmainへ統合してください。

PWAはHTTPSで公開されます。iPadでバックグラウンド通知を受けたい場合は、Safariの共有メニューから「ホーム画面に追加」して、追加したアイコンから起動します。

## 2. Ably Dashboard

### API Key

1. Ably Dashboardで対象アプリを開きます。
2. API Keysから専用キーを作成します。
3. API Key capabilityには `camera:*` のpublish権限を設定します。Pushを利用する場合は、同じ範囲に `push-subscribe` も許可してください。クライアントJWTはGASコードでデバイス・コントローラー単位に限定します。
4. `keyName:keySecret` 形式の値をコピーします。
5. Apps ScriptのScript Propertiesへ `ABLY_API_KEY` として登録します。
6. API SecretをHTML、JavaScript、APK、GitHubへ書き込まないでください。

Web SDK: `@ably/pubsub-device@3.3.0`
Android SDK: `io.ably.pubsub:device:2.2.0`

GASが端末・コントローラーに限定した5分有効JWTを発行します。

### Push通知の有効化

動体検知通知を使う場合、Ably側でPush設定が必要です。

1. Ably Dashboardの対象アプリでPush Notificationsを開き、Web Pushを利用可能にします。
2. Pushが有効なChannel Ruleを作成し、`camera:*:to-controller:*` に該当する返信チャンネルを対象にします。ルールではPushを有効化します。
3. API KeyにはGASのREST publishができる権限を設定します。クライアント側にはGASが発行するJWTの `push-subscribe` 権限を付けています。
4. Web/PWAを開き、Androidをペアリングした後、「PWAバックグラウンド通知を設定」を押して通知許可を与えます。
5. iPadではホーム画面に追加したPWAを起動してから通知許可を行います。

Ably Pushは受信チャンネルのPush購読へ通知します。通知本文は「Androidカメラが動きを検知しました。」だけで、カメラ画像・映像・音声・座標は通知に含めません。Ably Dashboard側のPush Rule設定がない場合、リアルタイム通信は動いてもPush通知は届きません。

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

Push通知のAbly REST publishはGASから実行します。秘密鍵はScript Propertiesに保持されます。API Key secretをPWAやAPKへ含めないでください。

## 4. Android APK

GitHub Actionsの `Web3 validation and Pages deployment` ワークフローでAndroid Buildが成功すると、`remote-camera-web3-debug-apk` Artifactが作成されます。

1. Actions → 最新の対象ブランチの実行を開きます。
2. ArtifactsからDebug APKをダウンロードします。
3. Androidへ転送してインストールします。
4. 初回はカメラ・マイク・通知を許可してください。位置情報は任意です。
5. 「今すぐ開始」または開始・終了時刻を入力して「指定時刻に予約」を押します。
6. ペアリングコードまたはQRコードをPWAで読み込みます。

Debug APKは毎回のActions実行で署名が変わる場合があります。既存APKへ上書きできない署名エラーが表示されても、すぐに旧アプリを削除しないでください。削除するとアプリ内の端末秘密情報が失われる可能性があります。正式な更新用APKは固定の署名鍵をGitHub Secretsで管理するReleaseビルドに切り替えてください。

## 5. 動作確認順

1. Androidで監視待機を開始し、QRまたは8桁コードでペアリングします。
2. 同じWi-Fi内で映像・音声・PTT・カメラ切替・ライトを確認します。
3. RTC接続後、PWA操作がDataChannel ACKで返ることを確認します。
4. 「Android待機中も動体検知する」を有効にし、RTCを切断後に動体検知を試します。
5. PWA通知を有効にし、iPadホーム画面PWAを閉じた状態で通知を確認します。
6. Android通知欄の「監視を停止」を押し、カメラ・マイク・ネットワークが止まることを確認します。
7. Wi-Fiとモバイル通信など、別ネットワーク間で接続試験を行います。

## ネットワーク注意

このバージョンはTURN / SFUを利用しません。Ablyはシグナリングのみでメディアを中継しません。STUNで直接ICE接続できないNAT・キャリア網の組合せでは接続できない場合があります。
