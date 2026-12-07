# Remote Camera Web3 セットアップ

## 1. GitHub Pages

1. GitHubで `a09848281-prog/web3` を開く。
2. Settings → Pages → Build and deployment で GitHub Actions を選ぶ。mainにマージされると、Webファイルだけをdistにまとめて自動公開する。
3. `main` は統合用。開発中は `feature/v3.0-ably-qr-p2p` を使う。
4. feature branch のプレビューは Pages に自動公開されない。PR作成後、CIで静的検査する。プレビュー公開前に main へのマージが必要。

## 2. Ably

1. Ably Dashboardでアプリを開き、API Keysから専用キーを作る。
2. API Key側のChannel capabilityは `camera:*` に対して publish / subscribe を許可する。端末・コントローラー単位の最終権限はGASが発行するJWTで狭める。
3. API Keyの秘密部分はApps ScriptのScript Propertiesだけに保存し、ブラウザー・APK・GitHubへ渡さない。
4. SDKはMAUアカウント向けのデバイスSDK `@ably/pubsub-device` 3.xを使う。現在のWeb実装は3.3.0に固定。
5. Ably API KeyはGASの Script Properties に `ABLY_API_KEY` として保存する。
6. GASが端末ごとに限定したclientIdとchannel capabilityを含む短命JWTを発行する。

## 3. GAS

1. Google Sheetsで管理用の新しいスプレッドシートを作成し、Extensions → Apps Scriptから紐づいたApps Scriptを開く。
2. このリポジトリの `gas/Code.gs` を貼り付けて保存する。
3. Apps Scriptのプロジェクト設定 → スクリプト プロパティに `ABLY_API_KEY` を設定する。値はAbly DashboardのAPI Key文字列 `keyName:keySecret` 全体。鍵の秘密部分はGitHubやWebに置かない。
4. Script Property `DB_SPREADSHEET_ID` にスプレッドシートIDを設定する。IDはスプレッドシートURLの `/d/` と次の `/edit` の間にある部分。
5. Apps Scriptエディタで関数 `setupDatabase` を選んで実行し、Google Sheetsへのアクセスを許可する。既存データは初期化しない。
6. Deploy → New deployment → Web app。Execute as: Me。アクセス範囲は用途とGoogleアカウントの制約に合わせて設定する。
7. 発行された `/exec` URLを `config.json` の `gasUrl` に設定し、GitHubへ保存する。URLはAPKもこのファイルから読み込むため、mainに反映されてからAPKを配布する。
8. 初回テストではテスト用端末・テスト用QRだけを使う。公開前にレート制限・認可・ログマスキングを確認する。Ably API Keyはpublish/subscribeを含む必要な範囲を設定するが、発行される端末JWTは端末IDとペアリングごとのチャンネルに限定される。

## 4. QRペアリング形式

QRはWebアプリのHTTPS URLの fragment にJSONをbase64url化した値を付ける形式。

`https://<pages-host>/web3/#pair=<base64url-json>`

JSONには `pairId`, `token`, `deviceId`, `issuedAt` を含める。tokenは一回限り・120秒で失効。URL fragmentはHTTPリクエストに送られないが、ブラウザー履歴にも残さない実装とする。QRトークン自体をログに記録しない。

## 5. Webローカル確認

静的ファイルをHTTPSまたはlocalhostで配信する。カメラ・マイク・Service Workerにはsecure contextが必要。単純なfile://起動は不可。

## 6. Android APK

GitHub Actionsの Android APK Build が成功したら workflow artifact を取得する。APKをGalaxy A22 5Gでインストールし、通知・カメラ・マイク権限を確認する。強制停止・再起動・Doze後の自動起動を前提にしない。

## 注意

- Web・GAS・AndroidのAbly/WebRTC経路とCIビルドは統合済みです。ただしGAS URL・Ably API Key・スプレッドシート設定後の実機接続確認は別途必要です。
- TURN/SFUは使用しません。STUNで直接ICE接続できないネットワークでは接続失敗となります。Ablyはシグナリングのみで映像を中継しません。
- Sheetsへ保存するのは管理メタデータのみ。映像・音声・静止画バイナリは送信しません。
