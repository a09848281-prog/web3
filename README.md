# Remote Camera Web3 3.3

Androidスマートフォンをカメラにし、iPad / PCのWeb・PWAから遠隔監視する個人向け監視システムです。旧 `web2` は変更せず参照用として保持します。

> **開発状態:** 3.3の自動検査とDebug APKビルドを実施する段階です。CI成功はGalaxy A22・iPad Safari・別ネットワーク上での実動作を保証しません。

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
2. **Ably** は接続要求とSDP / ICEなどのセッションシグナリングを運びます。通常のAndroid操作命令はAblyへ送らず、GASのCommands表もリアルタイム操作には使いません。
3. **WebRTC DataChannel** は接続後のカメラ切替、ライト、音量、画質、位置取得、Android設定の反映、ACK、通信統計を運びます。設定値はGASとブラウザーにも保存しますが、Androidへの操作命令はDataChannelだけで送ります。
4. RTC未接続中は、AndroidがGASへ標準60秒間隔で登録・ペアリング失効状態を確認します。接続中はDataChannelの統計を送るため、このGAS確認は停止します。
5. **Ably Push** は待機中の動体検知通知だけに利用します。Androidは低解像度の画像サンプルを端末内で比較し、検知したときに「動きを検知しました」という通知だけを送ります。画像・映像・音声は送信・保存しません。

## 機能

ライブ映像、元解像度優先の表示、画質/FPS/通信量モード、カメラ切替、ライト、ズーム、双方向音声、PTT、シンプルなマイク設定、動体検知、PWA通知、位置情報/地図/履歴、端末診断、通信量統計、自動再接続、最大3ビューアー、ブックマークレット。

Androidアプリでは開始・終了時刻を `HH:mm:ss` で指定できます。日付をまたぐ予約と「今すぐ開始」に対応します。通知欄の「監視を停止」からForeground Serviceを停止できます。

## セットアップ

手順は [`docs/SETUP.md`](docs/SETUP.md) を参照してください。25項目の監査記録は [`docs/BUG-AUDIT-3.3.md`](docs/BUG-AUDIT-3.3.md) にあります。

## ネットワーク制約

- TURN / SFU / メディア中継サーバーは使用しません。STUNで直接接続します。
- AblyはシグナリングとPushのみで、映像・音声を中継しません。
- NAT・キャリア網・ファイアウォールの組合せによっては、別ネットワーク間のWebRTC接続に失敗します。全ネットワークでの接続は保証できません。
- Firebase / FCM、独自VPS、Socket.IOサーバーは使いません。

## 重要な制約

- iPadでバックグラウンドPushを受け取るには、対応iPadOSのホーム画面に追加したPWAから通知設定を行う必要があります。通常のSafariタブでは通知できない場合があります。
- 動体検知は待機中のカメラを使用するため、RTC映像配信中は停止します。
- Androidの強制停止、OSによるサービス終了、端末再起動後の自動復帰は保証されません。
- Debug APKはテスト用です。既存Debug版からの更新で署名不一致になる場合があります。アプリを削除する前に、既存のペアリング情報を保護してください。
