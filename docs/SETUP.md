# Remote Camera Web3 3.2 セットアップ

## 1. GitHub Pages

プレビュー公開先:

`https://a09848281-prog.github.io/web3/`

開発ブランチを直接公開する場合:

1. GitHubで `a09848281-prog/web3` を開きます。
2. Settings → Pages → Build and deployment を開きます。
3. Sourceを `Deploy from a branch` にし、Branchを `feature/v3.0-ably-qr-p2p`、Folderを `/(root)` にして保存します。
4. `index.html` と `config.json` が同じブランチのrootにあることを確認します。

正式運用へ切り替えるときは、レビュー・実機テスト後にPRをmainへ統合し、PagesをGitHub Actions方式へ切り替えます。

## 2. Ably

Ablyは本システムのリアルタイム通信路です。Pub/Sub Device SDKはWebSocket系の接続を利用し、ブラウザーとAndroidの両方から利用します。

1. Ably Dashboardでアプリを開き、API Keysから専用キーを作成します。
2. Channel capabilityは実装の `camera:*` に対しpublish / subscribeを許可します。
3. API Key文字列全体 `keyName:keySecret` をコピーします。
4. Apps ScriptのScript Propertiesに `ABLY_API_KEY` として登録します。
5. API KeyのsecretをPWA、APK、GitHubのソースやIssueへ貼らないでください。

SDK:
- Web: `@ably/pubsub-device@3.3.0`
- Android: `io.ably.pubsub:device:2.2.0`

GASが端末・コントローラーごとの権限を絞ったJWTを5分有効で発行します。クライアント側にAbly API Key secretを埋め込みません。

## 3. Google Sheets / Apps Script

1. Google Sheetsで新しい管理用スプレッドシートを作成します。
2. 拡張機能 → Apps Scriptを開きます。
3. このrepoの `gas/Code.gs` でApps Scriptのコードを置き換えて保存します。
4. Apps Scriptのプロジェクト設定 → スクリプト プロパティに `ABLY_API_KEY` を登録します。
5. スプレッドシートに紐づくApps Scriptなら、関数一覧から `setupDatabase` を実行し、初回のGoogle権限を許可します。通常は関数が `DB_SPREADSHEET_ID` を保存し、8シートを確認・作成します。既存データは消去しません。
6. Apps Scriptの `/exec` URLをブラウザーで開き、health JSONを確認します。正常時の要点は `databaseReady: true`, `missingSheets: []`, `schemaErrors: []` です。
7. Deploy → New deployment → Web app。Execute asは自分、アクセスは外部のPWA / Androidから到達できる設定にします。
8. 発行された `/exec` URLを `config.json` の `gasUrl` に設定します。必ず `https://script.google.com/macros/s/.../exec` で終わる形にします。
9. GASコード更新後は、Deploy → Manage deployments → Edit → VersionでNew versionを選び、Deployします。ソースを保存しただけでは既存デプロイへ反映されません。

> standalone Apps ScriptでActive Spreadsheetが取得できない場合のみ `DB_SPREADSHEET_ID` を手動設定してください。通常のスプレッドシート紐づき構成では `setupDatabase` が保存します。

## 4. APKの設定取得とDNSエラー

Android APKはまずGitHub Pagesの `config.json` を取得します。接続できない場合は、端末に保存済みのGAS URL、またはAPK内に含めた公開GAS URLを利用します。**`raw.githubusercontent.com` へ接続する必要はありません。**

GAS URLは公開情報です。Ably API secretやTURN共有秘密はGASのScript Propertiesだけに保存します。

## 5. 任意TURN設定

TURNサーバーを準備していない場合、この節は飛ばしてください。未設定時はSTUNで直接接続しますが、ネットワークによっては接続に失敗します。

この実装はcoturn REST API形式の一時認証情報を生成します。TURNサーバー側でREST / shared-secret認証が必要です。Apps Script → プロジェクト設定 → スクリプト プロパティへ次を登録します。

| Property | 内容 |
|---|---|
| `TURN_URLS` | `turn:host:3478?transport=udp` や `turns:host:5349?transport=tcp`。複数はカンマ・セミコロン・改行で区切る |
| `TURN_SHARED_SECRET` | coturn側の `static-auth-secret` と同じ秘密値 |
| `TURN_CREDENTIAL_TTL_SECONDS` | 任意。300～86400秒。未設定時は3600秒 |

GASが認証済みcamera/controllerへ有効期限付きusernameとHMAC-SHA1 credentialを発行します。共有秘密そのものはPWAやAPKへ送られません。TURNサーバー側のTLS、認証、利用制限、ログ設定は別途安全に構成してください。

## 6. QRペアリング

- AndroidでQRを表示します。PWA内カメラまたは端末標準カメラで読み取れます。
- 8桁コードの手入力も可能です。
- QRとコードは1回限り・10分有効です。
- QR fragmentは読み取り直後にブラウザーURLから取り除きます。
- Web2の保存済みペアリング情報はWeb3へ自動移行しません。Web3で再ペアリングしてください。

## 7. 予約時刻

Androidアプリの開始時刻と終了時刻は `HH:mm:ss` 形式です。例: `21:05:03`。予約開始ボタンは、入力された開始時刻が過ぎている場合は翌日の同時刻を予約します。終了時刻が開始時刻より前の場合は日付をまたぐ予約として扱います。「今すぐ開始」は現在時刻から終了時刻まで動作します。終了時刻と開始時刻が同じ場合は予約できません。

## 8. Android APK

1. GitHub Actionsを開き、開発ブランチの最新runを選びます。
2. `android-build` 成功runから `remote-camera-web3-debug-apk` artifactをダウンロードします。
3. ZIPを展開し、`app-debug.apk` をGalaxy A22 5Gへ転送します。
4. インストールを許可し、カメラ・マイク・通知など必要な権限を許可します。
5. 「今すぐ開始」または「指定時刻に予約」を使い、QR / 8桁コードでPWAとペアリングします。

package IDは `jp.a09848281.remotecamera.web3` です。旧アプリと共存できる設計です。

## 9. 通信の動作確認

1. 同一Wi-FiでQRペアリング、映像、音声、PTTを確認。
2. カメラ切替、ライト、画質/FPS、マイク設定を確認。
3. 接続前のコマンド（位置取得など）がAbly経由でAndroidへ即時届き、応答がPWAへ返ることを確認。
4. 接続中はDataChannelで操作・テレメトリが動くことを確認。
5. Wi-Fi対モバイル回線など別ネットワークで確認し、TURN未設定 / 設定時を分けて試験。
6. iPad Safari / PWAとWindows Chromeで確認。
7. 3台のViewer、長時間接続、画面ロック、予約時刻を試験。

AndroidはDataChannelが開いていない間、登録状態・設定・失効確認のためGASへ標準60秒間隔で確認します。通常操作のリアルタイム送信はAblyを使い、GASのCommands表を逐次ポーリングしません。映像接続中はDataChannelで制御し、GAS確認を停止します。

Androidの強制停止、再起動、Doze、バッテリー最適化やOS権限制限後に必ず自動復帰するとは限りません。Foreground Service通知から停止できることも確認してください。

## 秘密情報の取り扱い

GitHubの公開ファイルに置くのはGAS URLなど公開前提の設定だけです。Ably API Key Secret、TURN shared secret、deviceSecret、controllerTokenはGitHub・PWA・APKへ埋め込まないでください。
