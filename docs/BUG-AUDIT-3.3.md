# Remote Camera Web3 3.3 — 25項目 品質・不具合監査

対象: `feature/v3.0-ably-qr-p2p` のPWA / Kotlin Android / GAS / Ably / WebRTC。
静的ソース監査とCIで確認する項目、実機試験が必要な項目を分けて記録します。

| # | 分類 | 優先度 | 確認内容 | 3.3での対応・判定 |
|---:|---|---|---|---|
| 1 | Android設定DNS | 高 | raw GitHubホストのDNS障害で初期化が止まる | Pages設定 → 保存済みURL → APK内URLの順にフォールバック |
| 2 | GAS初期化 | 高 | GAS URLの空欄・不正形式で待機を開始する | `/exec`形式を検証してから有効化 |
| 3 | Ably認証 | 高 | API Key secretをPWA/APKへ埋め込む | Script Propertiesに保持し、5分JWTを発行 |
| 4 | チャンネル権限 | 高 | 他コントローラーの返信を購読できる | controller ID単位の応答チャンネル権限 |
| 5 | QRペアリング | 高 | QR値の改ざん・期限切れを受け入れる | device ID一致、8桁token、10分期限、GAS側hash検証 |
| 6 | Ablyイベント検証 | 高 | 偽sender / stale / duplicateを処理する | clientId、device、channel、timestamp、expiry、messageIdを検証 |
| 7 | 通常命令経路 | 高 | 接続前命令がAbly/GAS polling経由で届く | 通常命令はRTC DataChannelのみ。Ablyはセッションシグナリングのみ |
| 8 | ACK相関 | 高 | 異なる要求のACKを取り違える | requestIdでPromiseを対応付け、timeoutと切断時rejectを実装 |
| 9 | GAS Commands表 | 中 | 古いcommand queueが操作経路として残る | 新Web/Android経路ではcommandsを読み取らない |
| 10 | ICEサーバー | 高 | TURN設定や秘密情報がアプリ側に混入する | GAS / Android / PWAをSTUN-onlyに制限 |
| 11 | NAT越え | 高 | STUNだけで全ネットワークにつながると誤認する | TURN/SFUなし。直接ICE不可のネットワークがあることを明記 |
| 12 | RTC初期ICE | 高 | 初回Offer受信よりICEサーバー取得が遅れる | Ably購読開始前に初期ICE設定を取得 |
| 13 | カメラ排他 | 高 | 待機中の動体検知とRTCカメラが同時に開く | Offer前にMotionMonitorCameraを停止し、RTC最後の切断後に再開 |
| 14 | 動体検知データ | 高 | 検知用画像を保存・送信してしまう | 32x18輝度サンプルを端末内で比較。画像ファイル・動画を作成しない |
| 15 | 動体検知頻度 | 中 | 短時間にPushが大量発生する | 20秒のGAS/端末クールダウン |
| 16 | Push認証 | 高 | 任意の第三者がPush APIを実行する | Android deviceSecret認証、Script PropertiesのAbly Key |
| 17 | Push購読 | 高 | ブラウザーが通知対象チャンネルを購読していない | Ably Push.activateとchannel.push.subscribeClientを実装 |
| 18 | Pushルール | 高 | Ably DashboardでPush無効のまま通知を送る | Dashboardの対象チャンネル/namespaceでPush Rule有効化が必要と明記 |
| 19 | iPad Push | 高 | Safariタブでもバックグラウンド通知されると誤認 | 対応iPadOSのホーム画面PWAを使う運用条件を説明 |
| 20 | 通知プライバシー | 高 | 通知本文に画像や位置を含める | 汎用の「動きを検知しました」のみ。画像/音声/位置はPushしない |
| 21 | Android通知停止 | 高 | 待機中に停止方法がなくなる | Foreground通知に明示的な停止PendingIntentを配置 |
| 22 | 通知権限 | 中 | Android 13以降で通知なしに待機を始める | 起動前にPOST_NOTIFICATIONS許可を確認 |
| 23 | 月間通信量 | 中 | アプリの通信量が月をまたいで正しく集計されない | UID TrafficStats差分を月別SharedPreferencesへ保存 |
| 24 | Safari全画面 | 中 | Fullscreen API非対応時に映像が小さい/閉じられない | CSS固定全画面フォールバックとボタン状態更新 |
| 25 | 実機長時間試験 | 高 | CIだけでカメラ・バッテリー・別ネットワークの動作を保証する | 実機試験が未完了。CI greenを商用品質の証明として扱わない |

## 通信ルート

- **GAS:** 登録、ペアリング、失効状態、JWT発行、履歴管理、動体Pushの認証・送信。
- **Ably:** SDP / ICE / hangup / unpairとPush通知のみ。通常操作命令は送らない。
- **WebRTC DataChannel:** 接続後のAndroid操作、ACK、テレメトリ。
- **WebRTC Media:** STUNを使う直接ICE接続。TURN/SFU/メディア中継なし。
- **GAS fallback:** DataChannel未接続中だけ、登録・ペアリング・失効状態を標準60秒間隔で確認。

## 実機で必ず確認する項目

1. Galaxy A22 5G / Android 13で、待機中のMotion Cameraが動作し、RTC接続前にカメラを解放する。
2. 同一Wi-Fiで映像、音声、PTT、ライト、カメラ切替、位置取得を確認する。
3. PWA設定を変更し、RTC DataChannelのACKが返ることを確認する。
4. iPadOSのホーム画面PWAでPushを許可し、PWAを閉じた状態でも通知が届くか確認する。
5. Android通知から停止した後、カメラ・マイク・Ably・位置取得が停止することを確認する。
6. Wi-Fi / モバイル / 別キャリア間のSTUN-only接続を試す。接続できない環境があることを記録する。
7. 画面ロック、長時間待機、バッテリー低下、発熱、ネットワーク断・復帰を試す。

## リリース判定

- 自動ソースチェックとAndroid Debug APKビルド: CIで確認する。
- 実機カメラ、Push、PWAバックグラウンド、別ネットワーク、長時間安定性: 実機試験が必要。
- Debug APKはテスト用。正式配布には固定署名鍵によるRelease APK、セキュリティレビュー、プライバシー/法務確認、負荷・費用評価が必要。
