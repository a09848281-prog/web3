# Remote Camera Web3 4.0.0

Androidスマートフォンをカメラにし、iPad / PCのWeb・PWAから遠隔監視するシステムです。旧 `web2` は変更せず参照用として保持します。

> **開発状態:** v4.0.0は接続復旧・ICE候補順序・RTC後始末・マイク解放を重点改善したリリース候補です。自動検査とAPKビルドだけでは実機品質を保証できません。Galaxy A22・iPad Safari・学校/自宅/モバイル回線での最終確認は引き続き必要です。

## アーキテクチャ

- Android: Kotlin APK + Foreground Service
- Viewer: HTML / CSS / JavaScript、Web・PWA・ブックマークレット
- Pairing: QRコードまたは8桁コード。Androidで10分 / 1時間 / 24時間 / 無制限を選択。コードは1回限り
- Signalling: Ably Pub/Sub（WebSocket transport）
- Connected controls: WebRTC DataChannel（カメラ・マイクON/OFF・ライト・音量・設定・ACK）
- Device status: Ably status channel heartbeat（約10秒間隔・Web側約35秒でタイムアウト判定）
- Media: WebRTC + STUNによる直接ICE接続
- Management: Google Apps Script + Google Sheets
- Hosting / build: GitHub Pages / GitHub Actions

## 通信経路

1. **GAS** は端末登録、ペアリング、権限確認、5分有効のAbly JWT、設定・位置履歴などの管理を担当します。
2. **Ably Pub/Sub** は接続要求・SDP / ICE・ペアリング完了通知・切断などをリアルタイムに運びます。
3. **WebRTC DataChannel** は接続後のカメラ切替、ライト、Androidスピーカー音量、画質、位置取得、設定、ACKを運びます。接続中の通常操作にGASポーリングは使いません。
4. RTC未接続中は、AndroidがGASへ登録・ペアリング失効状態を確認します。ペアリング待機中は短い間隔、接続中は低頻度の状態確認へ切り替えます。
5. WebRTCメディアはDTLS-SRTP、DataChannelはDTLSで暗号化します。AblyとGASはTLS / HTTPSを使用します。

## v4.0.0の接続安定性改善

- AndroidはOfferより先に届いたICE候補を返信チャンネル単位で一時保留し、PeerConnection生成後に渡します。古い候補は30秒で破棄します。
- AndroidはPeerConnection作成後45秒以内にDataChannelが開かないセッションを失敗扱いにし、Viewer単位で後始末します。
- ICE候補のAbly送信を最大3回再試行し、失敗した候補を黙って放置せず、そのセッションを終了します。SDP Answerの送信失敗も同様に失敗処理へつなぎます。
- 最後のViewerが切断・失敗・待機停止したとき、AudioTrackを無効化して破棄し、PeerConnectionFactory・AudioDeviceModule・EGLも解放してから待機へ戻します。
- Androidの監視停止と進行中Offerを停止ガードとRTCロックで直列化し、停止後に古いOfferがRTCを再生成しないようにします。
- Web側はPeerConnectionの`connected`だけでハンドシェイク監視を解除せず、DataChannelも`open`になった時点で解除します。45秒以内に揃わなければ自動復旧します。

## v3.11.0から引き継いだ主な改善

- WebからAndroidカメラとAndroidマイクを個別にON/OFFできます。制御はWebRTC DataChannelのACK付きコマンドを使用します。
- Android Foreground ServiceはAblyの専用ステータスチャンネルへ約10秒ごとに生存通知を送信します。Webは通知を受信してオンライン表示を更新し、約35秒間通知が途切れるとオフラインとして表示します。
- Webのライブ映像下に過去1時間のタイムラインを追加しました。15秒区間の映像・音声をIndexedDBへ保存し、スライダーで選んで再生できます。
- 履歴動画は閲覧側のブラウザー内だけに保存され、クラウドへは送信しません。カメラOFF中は録画を一時停止します。

- ライト点灯時に撮影中のカメラIDを優先して失敗しやすかった処理を改善。別の対応背面フラッシュを先に試し、最後に撮影中カメラを試します。
- ロック画面・生体認証などでカメラが中断された場合、カメラキャプチャを再初期化して復旧を試みます。
- Wi-Fi / モバイル回線の変更をAndroid側でも検出し、AblyでPWAへ通知して再接続を早めます。
- Bookmarkletの↻でWebページを更新したとき、Android側がRTC DataChannelのCLOSEDを検出し、終了したViewerのPeerConnectionだけを速やかに解放します。
- Webの通信統計に、実際に選択されたICE候補の種類（host / srflx / prflx）・UDP/TCP・IPv4/IPv6を表示し、NAT越えの経路を確認しやすくします。IPアドレスそのものは表示しません。
- TURNなしNAT越えはGoogle 2系統＋CloudflareのSTUN、Trickle ICE、Android側のIPv6候補収集継続を組み合わせます。接続後のメディアは直接P2Pであり、STUN/Ablyはメディア中継をしません。
- APKを再度開いてもForeground Serviceの状態とRTC接続状態を分けて表示します。
- Webペアリング成功をAblyですぐAndroidへ通知し、APK側の「未接続」表示が残る問題を軽減します。
- ペアリングコードの期限を10分 / 1時間 / 24時間 / 無制限から選べます。無制限でもコードは1回限りで、使用または再発行で無効になります。
- 16:9 / 4:3 / 1:1 / 9:16の撮影比率選択を廃止し、選択カメラが対応する撮影サイズから元の比率を保って選びます。広角レンズを含む対応カメラから水平画角の広い背面カメラを優先します。
- Web側の音量スライダー操作をRTC DataChannelでAndroidへ即時送信し、Androidの通話・メディア音量へ適用します。
- PWAのキャッシュ更新を改善し、ブックマークレットを単一の管理ファイルから読み込みます。埋め込み制限のあるサイトでは別タブで開けます。
- UIは白基調のまま、色のアクセントを増やし、大きな映像領域を維持します。

## 機能

ライブ映像、画質/FPS/通信量モード、カメラ・マイクON/OFF、ライト、ズーム、双方向音声、過去1時間のローカル履歴再生、オンライン/オフライン表示、PTT、Androidスピーカー音量、シンプルなマイク設定、動体検知、位置情報 / 地図 / 履歴、端末診断、通信量統計、自動再接続、最大3ビューアー、ブックマークレット。

Androidアプリでは予約なしで無期限の監視待機を開始できます。時刻予約はピッカーから設定し、通知欄の「監視を停止」からForeground Serviceを停止できます。

## バージョンとGAS

Web/APKのリリース番号は **4.0.0**、GAS APIの互換バージョンは **3.11.0** のままです。今回の接続・RTC・マイク解放の修正はWebとAndroid APKに含まれ、GASのAPI仕様・Sheetsスキーマは変更していません。`config.json`の`appVersion`はGAS API互換バージョン、`releaseVersion`はWeb/APKリリース番号です。既存GASデプロイの更新は不要です。

## 最短セットアップ

| 順番 | 作業場所 | やること |
|---|---|---|
| 1 | **GitHub** | Actions が成功し、Pages が公開されていることを確認 |
| 2 | **GAS** | `gas/Code.gs` を Apps Script に貼り付け、デプロイを「新しいバージョン」で更新 |
| 3 | **Ably** | Pub/Sub アプリの API キーを GAS のスクリプトプロパティ `ABLY_API_KEY` に設定 |
| 4 | **APK** | Actions の `remote-camera-web3-debug-apk` をダウンロードして Android にインストール |
| 5 | **Web / PWA** | 公開ページを開き、APKに表示されたQRコードを読み取って接続 |

### よく使うリンク

- Webアプリ: https://a09848281-prog.github.io/web3/
- GitHubリポジトリ: https://github.com/a09848281-prog/web3
- GitHub Actions: https://github.com/a09848281-prog/web3/actions
- GASコード: https://github.com/a09848281-prog/web3/blob/main/gas/Code.gs
- [詳しいセットアップ](docs/SETUP.md)
- [v4.0.0の50項目レビュー](docs/BUG-AUDIT-4.0.0.md)
- [v3.11.0の監査記録](docs/BUG-AUDIT-3.11.0.md)
- [TURNなしNAT越えの設計](docs/NAT-TRAVERSAL.md)
- [通信プロトコル](docs/PROTOCOL.md)

### 画質の初期設定

初期値は **720p・軽量自動モード・最大20FPS・最大約1.2Mbps** です。通信状態に応じて送信量を抑えます。画質を優先するときは「標準」または「高画質」へ変更できます。「節約」は最大15FPS・約650kbpsです。

### 更新の確認方法

GitHub Actions の `web-check` と `android-build` が両方成功していることを確認します。Web公開は `deploy-pages` の成功後に反映されます。GASはGitHub更新だけでは自動反映されないため、Apps Scriptへ `gas/Code.gs` を反映し、新しいバージョンで再デプロイしてください。APKはActionsの実行ごとに生成される成果物を使います。

## ネットワーク制約

- TURN / SFU / メディア中継サーバーは使用しません。STUNで直接接続します。
- Ablyはリアルタイムシグナリングのみで、映像・音声を中継しません。
- NAT・キャリア網・ファイアウォールの組合せによっては、別ネットワーク間のWebRTC接続に失敗します。全ネットワークでの接続は保証できません。
- Firebase / FCM、独自VPS、Socket.IOサーバーは使いません。

## 重要な制約・商用公開前の条件

- 1時間履歴はWeb閲覧側がAndroidへ接続している間だけ蓄積されます。接続前・Androidがオフラインだった時間・Web画面を閉じていた時間の映像は復元できません。利用ブラウザーのMediaRecorder対応と保存容量により、実際に保持できる時間は1時間未満になる場合があります。履歴はブラウザーのサイトデータ削除で消えることがあります。
- オンライン/オフラインはAblyへの生存通知を基準にした状態です。ネットワーク障害やAblyに接続できない場合もオフライン表示になります。
- PWA Push通知と、Android待機中の動体Push通知は提供しません。動体検知はWeb画面で映像を表示している間のブラウザー内解析です。
- Androidの強制停止、OSによるForeground Service終了、端末再起動後の自動復帰は保証されません。
- 一部の端末ではCamera2 HALが撮影中のライト操作を拒否する場合があります。Galaxy A22で撮影中の点灯・消灯を確認してください。
- 無制限ペアリングコードは時間で失効しません。コードは公開せず、ペアリング後は再利用できません。
- Debug APKはテスト用です。既存Debug APKから更新すると署名不一致になる場合があります。アプリを削除する前に既存のペアリング情報を保護してください。
- 商用公開には、実機試験、固定署名鍵のRelease APK、プライバシー表示、利用規約、障害監視、サポート・運用手順、負荷・セキュリティレビューが別途必要です。
