# Remote Camera Web3 3.4

Androidスマートフォンをカメラにし、iPad / PCのWeb・PWAから遠隔監視する個人向け監視システムです。旧 `web2` は変更せず参照用として保持します。

> **開発状態:** 3.4の自動検査とDebug APKビルドを実施する段階です。CI成功はGalaxy A22・iPad Safari・別ネットワーク上での実動作を保証しません。

## アーキテクチャ

- Android: Kotlin APK + Foreground Service
- Viewer: HTML / CSS / JavaScript、Web・PWA・ブックマークレット
- Pairing: QRコードまたは8桁コード、1回限り・10分有効
- Signalling: Ably Pub/Sub（offer / answer / ICE / hangup / unpair）
- Connected controls: WebRTC DataChannel（通常操作・ACK・テレメトリ）
- Media: WebRTC + STUNによる直接ICE接続
- Management: Google Apps Script + Google Sheets
- Hosting / build: GitHub Pages / GitHub Actions

## 通信経路

1. **GAS** は端末登録、ペアリング、権限確認、5分有効のAbly JWT、位置履歴などの管理を担当します。
2. **Ably Pub/Sub** はWebSocketベースのリアルタイム経路として、接続要求・SDP / ICE・切断・ペアリング解除を運びます。RTC接続の開始前後のセッション制御はAblyを使います。
3. **WebRTC DataChannel** は接続後のカメラ切替、ライト、音量、画質、位置取得、Android設定の反映、ACK、通信統計を運びます。接続中の操作はDataChannelへ先に送り、GASへの保存はバックグラウンドで行います。
4. RTC未接続中は、AndroidがGASへ標準60秒間隔で登録・ペアリング失効状態を確認します。接続中はDataChannelの統計を送るため、このGAS確認は停止します。
5. PWAのPush通知機能とAndroid待機中の動体Push機能は3.4で削除しました。動体検知はWeb画面で映像を表示している間のローカル解析として利用できます。

## 機能

ライブ映像、元解像度優先の表示、画質/FPS/通信量モード、カメラ切替、ライト、ズーム、双方向音声、PTT、シンプルなマイク設定、動体検知、ローカル動体検知、位置情報/地図/履歴、端末診断、通信量統計、自動再接続、最大3ビューアー、ブックマークレット。

Androidアプリでは開始・終了時刻は時刻ピッカーで `HH:mm` を選択できます。予約なしで無期限の待機を開始でき、時刻予約は日付またぎにも対応します。通知欄の「監視を停止」からForeground Serviceを停止できます。

## セットアップ

手順は [`docs/SETUP.md`](docs/SETUP.md) を参照してください。重要不具合の監査記録は [`docs/BUG-AUDIT-3.4.md`](docs/BUG-AUDIT-3.3.md) にあります。

## ネットワーク制約

- TURN / SFU / メディア中継サーバーは使用しません。STUNで直接接続します。
- Ablyはペアリング後のリアルタイムシグナリングのみで、映像・音声を中継しません。
- NAT・キャリア網・ファイアウォールの組合せによっては、別ネットワーク間のWebRTC接続に失敗します。全ネットワークでの接続は保証できません。
- Firebase / FCM、独自VPS、Socket.IOサーバーは使いません。

## 重要な制約

- PWAのWeb Push通知は3.4では提供しません。Androidの監視待機中はForeground Service通知を表示し、そこから停止できます。
- 動体検知はPWAに映像が表示されている間のブラウザー内解析です。PWAを閉じた状態でのAndroid待機Pushは行いません。
- Androidの強制停止、OSによるサービス終了、端末再起動後の自動復帰は保証されません。
- Debug APKはテスト用です。既存Debug版からの更新で署名不一致になる場合があります。アプリを削除する前に、既存のペアリング情報を保護してください。
