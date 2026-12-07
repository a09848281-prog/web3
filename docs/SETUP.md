# Remote Camera Web3 3.1 セットアップ

## 1. GitHub Pages

現在のプレビュー公開先は次のURLです。

`https://a09848281-prog.github.io/web3/`

開発ブランチを直接プレビューする場合:

1. GitHubで `a09848281-prog/web3` を開きます。
2. Settings → Pages → Build and deployment を開きます。
3. Sourceを `Deploy from a branch` にし、Branchを `feature/v3.0-ably-qr-p2p`、Folderを `/(root)` にして保存します。
4. `index.html` と `config.json` が同じブランチのrootにあることを確認します。

正式運用へ切り替えるときは、レビュー・実機テスト後にPRをmainへ統合し、PagesをGitHub Actions方式に切り替えます。このリポジトリのActionsにはmain向けPagesデプロイjobがあります。開発ブランチをmainに統合する前に、公開先設定を確認してください。

## 2. Ably

1. Ably Dashboardで対象アプリを開き、API Keysから専用キーを作成します。
2. API KeyのChannel capabilityは、実装で使う `camera:*` のpublish / subscribeを許可します。GASが発行するJWT側では、camera / controllerごとに必要なチャンネルだけに権限を狭めます。
3. API Keyの文字列全体 `keyName:keySecret` をコピーします。
4. Apps ScriptのScript Propertiesへ `ABLY_API_KEY` として登録します。
5. API Keyの秘密部分をPWA、APK、GitHubのソースやIssueへ貼らないでください。

Web SDKは `@ably/pubsub-device@3.3.0)、Androidは `io.ably.pubsub:device:2.2.0` を使います。

## 3. Google Sheets / Apps Script

1. Google Sheetsで新しい管理用スプレッドシートを作成します。
2. 拡張機能 → Apps Scriptを開きます。
3. このrepoの `gas/Code.gs` の内容でApps Scriptのコードを置き換え、保存します。
4. Apps Scriptのプロジェクト設定 → スクリプト プロパティで `ABLY_API_KEY` を登録します。
5. スプレッドシートに紐づくApps Scriptなら、関数一覧から `setupDatabase` を実行します。初回のGoogle権限を許可します。通常、関数がスプレッドシートIDを `DB_SPREADSHEET_ID` として保存し、必要な8シートを確認・作成します。既存データは消去しません。
6. ブラウザーでApps Scriptの `/exec` URLを開き、health JSONを確認します。正常時の要点は `databaseReady: true`, `missingSheets: []`, `schemaErrors: []` です。
7. Deploy → New deployment → Web app。Execute asは自分、アクセスは外部のPWA / Androidから到達できる設定にします。GASの組織・Googleアカウント設定によって選べる公開範囲は異なります。
8. 発行された `/exec` URLを `config.json` の `gasUrl` に設定します。URLは必ず `https://script.google.com/macros/s/.../exec` で終わる形にします。
9. GASのコードを更新した後は、Deploy → Manage deployments → Edit → VersionでNew versionを選び、Deployします。ソースを保存しただけでは既存のWebアプリデプロイへ反映されません。通常URLは変わりません。

> standalone Apps ScriptでActive Spreadsheetが取得できない場合のみ、スクリプトプロパティ `DB_SPREADSHEET_ID` を手動で設定してください。スプレッドシートに紐づく通常構成では `setupDatabase` が保存します。

## 4. 任意TURN設定（必要な場合のみ）

TURNサーバーを用意していない場合は、この節を飛ばしてください。TURN未設定でもSTUNによる直接接続を試みますが、ネットワークによっては接続に失敗します。

このWeb3実装は **coturn REST API形式の一時認証情報** を生成します。TURNサーバー側でREST API / shared-secret認証を有効にしておく必要があります。

Apps Script → プロジェクト設定 → スクリプト プロパティへ次を登録します。

| Property | 内容 |
|---|---|
| `TURN_URLS` | `turn:host:3478?transport=udp` や `turns:host:5349?transport=tcp`。複数はカンマ・セミコロン・改行で区切る |
| `TURN_SHARED_SECRET` | coturn側の `static-auth-secret` と一致する秘密値 |
| `TURN_CREDENTIAL_TTL_SECONDS` | 任意。300～86400秒。未設定時は3600秒 |

GASが認証済みcamera/controllerに対して、有効期限付きusernameとHMAC-SHA1のcredentialを発行します。共有秘密そのものはPWAやAPKへ送られません。TURNサーバー側のTLS、認証、利用制限、ログ設定は別途安全に構成してください。TURNサーバーを持っていない場合に、これらの値を適当に作ってはいけません。

## 5. QRペアリング

- AndroidでQRコードを表示します。Webカメラ読み取り、または端末標準カメラでQRを読み取ります。
- 8桁コードを手入力する方法も使えます。
- コードとQRは一回限りで、10分で失効します。
- QRのURL fragmentにペアリング用データを含めます。PWAは読み取り後にfragmentをすぐURLから取り除きます。
- 旧Web2の保存済みペアリング情報はWeb3へ自動移行しません。Web3で再ペアリングしてください。

## 6. Android APK

1. GitHub Actionsを開き、開発ブランチの最新runを選択します。
2. `android-build` が成功したrunから `remote-camera-web3-debug-apk` artifactをダウンロードします。
3. ZIPを展開し、`app-debug.apk` をGalaxy A22 5Gへ転送します。
4. Androidでインストールを許可し、カメラ・マイク・通知など必要な権限を許可します。
5. アプリを開き「監視待機を開始」を押します。8桁コードとQRが表示されたらPWAとペアリングします。

package IDは `jp.a09848281.remotecamera.web3` です。旧アプリと共存できる設計です。以前のDebug APKは古い設定を含む可能性があるため、最新artifactを使ってください。

## 7. 実機試験の順番

1. 同一Wi-Fi内でQRペアリング、映像、音声、PTTを確認。
2. カメラ切替、ライト、画質/FPS、マイク設定を確認。
3. 位置情報、地図、履歴、動体検知、CSV出力を確認。
4. Androidをモバイル通信へ切り替えて再接続を確認。
5. TURN未設定で接続できないネットワークと、TURN設定時の接続を分けて確認。
6. iPad Safari / PWAとWindows Chromeで同じ操作を確認。

Androidの強制停止、再起動、バッテリー最適化、OSの権限制限後に必ず自動復帰するとは限りません。Foreground Serviceの通知から停止できることも確認してください。

## 秘密情報の取り扱い

GitHubの公開ファイルに置くのはGAS URLなど公開前提の設定だけです。Ably API Key Secret、TURN shared secret、deviceSecret、controllerTokenはGitHub・PWA・APKへ埋め込まないでください。
