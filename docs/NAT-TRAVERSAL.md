# TURNなしNAT越え設計（v3.10.0）

## 採用する構成

- シグナリング：Ably Pub/Sub。Offer / Answer / ICE候補 / 状態だけを送信します。
- メディアと操作：WebRTC PeerConnection / DataChannel。映像・音声・操作データをAblyやGASへ中継しません。
- 経路発見：STUN。GoogleとCloudflareのSTUNエンドポイントを併用し、1事業者の障害・到達制限への依存を抑えます。
- ICE：Trickle ICE。候補を収集でき次第Ablyで交換し、ICEが直接経路を検査・選択します。
- IP：OS・ブラウザー・libwebrtcが利用可能なIPv4 / IPv6候補を収集します。アプリ側でIPv4だけに固定したり、IPv6を無理に優先して候補を捨てたりしません。
- Android：IPv6をWi-Fiで無効化せず、GATHER_CONTINUALLYで経路変更後の候補も収集します。Webはブラウザー標準のICE候補収集とTrickle ICEを使用します。
- TURN / SFU：使用しません。TURN URLや認証情報を設定に追加せず、Android側もSTUN URLのみを採用します。

## 接続の流れ

1. WebとAndroidがAblyでシグナリングチャンネルに接続します。
2. WebがSDP Offerを送信し、AndroidがSDP Answerを返します。
3. 双方はローカル候補・STUNで観測したsrflx候補をTrickle ICEで交換します。
4. ICEがUDP経路の疎通確認を行い、利用可能な候補ペアから直接経路を選択します。
5. 接続後の映像・音声はDTLS-SRTP、操作はDTLS保護されたDataChannelで直接送ります。

接続後は選択されたICE候補ペアの種類（host / srflx / prflx）、トランスポート（UDP/TCP）、IPバージョン（IPv4/IPv6）をWebの通信統計へ表示します。これは接続経路の診断用で、IPアドレス自体は画面に出しません。

STUNは相手への映像・音声を中継しません。NATの外側から見えるIPアドレス・ポートなどの候補発見を補助するだけです。Ablyは接続を成立させるための情報交換に限定し、メディア本体は運びません。

## IPv6デュアルスタック

両端末にIPv6アドレスと有効な経路があり、ファイアウォールが必要なUDP通信を許可している場合は、IPv6候補ペアでIPv4 NATを避けられる可能性があります。WebRTCのICE実装に候補収集・選択を任せ、候補のIPバージョンをアプリ側で固定しない設計にします。

ただし、端末にIPv6アドレスが表示されるだけでは十分ではありません。IPv6の外向き経路・戻り通信・端末ファイアウォール・Wi-Fi AP側の隔離設定がすべて通信を許可する必要があります。IPv6が使えない環境ではIPv4候補にフォールバックします。

## 直接接続できない代表例

- 双方が宛先依存のポート割り当てを行うSymmetric NAT相当の環境。
- 片側が厳しいPort-restricted NATで、相手側がSymmetric NAT相当の環境。
- UDPを遮断する企業・学校・ホテル等のファイアウォール。
- キャリアCGN、二重NAT、ルーターのUDPセッション制限、端末間通信を隔離するWi-Fi。
- IPv6が片側だけ、またはIPv6ファイアウォールが戻り通信を拒否する環境。

この構成はTURNを使わない代わりに、全ネットワークでの接続保証をしません。上記の制約に当てはまる場合は、再試行を続けても直接経路が生まれないことがあります。アプリは「接続できない理由の診断」を改善し、無限に高速再試行して端末を重くしないようにします。

## v3.10.0での候補収集・軽量化

- STUNはGoogle 2系統とCloudflare 1系統を登録します。STUNサーバーは候補発見専用であり、映像・音声・DataChannelを中継しません。
- AndroidはWi-Fi上のIPv6候補を無効化せず、GATHER_CONTINUALLYを指定してネットワーク変更後の候補を追加収集します。候補が追加されたら既存のAblyシグナリングでTrickle ICE交換します。
- Webブラウザーは標準ICEが利用可能なIPv4/IPv6候補を収集し、Trickle ICEで随時交換します。JavaScriptから生のUDPソケットを操作する実装にはしません。

## v3.10.0での軽量化

- WebRTCの `iceCandidatePoolSize` を4から1へ減らしました。接続前の候補先行確保による余分なリソースを抑えます。
- Google STUNに加えてCloudflare STUN（`stun:stun.cloudflare.com:3478`）を設定し、STUN問い合わせ先を複数化します。Cloudflare公式ドキュメントではSTUN over UDPのポート3478が案内されています。
- Trickle ICEは維持します。Offer発行前の候補はキューに保持し、Offer発行後に順次送信します。
- 標準の `iceTransportPolicy: "all"` を維持します。`relay` 固定はしません。
- 初期画質は720p・軽量自動モード・最大20FPS・最大約1.2Mbpsに変更しました。高画質モードは手動選択できます。

## NAT越えの確認マトリクス

| テスト | 期待値 |
|---|---|
| 同一Wi-FiのIPv4 | 直接接続候補が選ばれること |
| 自宅Wi-Fi ↔ モバイル4G/5G | IPv4またはIPv6の直接候補が成功すること |
| IPv6対応固定回線 ↔ IPv6対応モバイル | IPv6候補ペアが利用できること |
| DS-Lite / MAP-E | ルーターとISPのNAT挙動により成功・失敗すること。固定保証しない |
| 対称NAT同士 | 失敗する場合があること。TURNなしでは救済しない |
| UDP遮断ネットワーク | 接続不可となること。TCP/TURNへ黙って迂回しない |
| Wi-Fi ↔ モバイル切替 | 新しいICEセッションで再接続し、古いセッション候補を混ぜないこと |

## 実装しない方式

libp2p DCUtR、WireGuard / wgrtc、生UDPソケット、TCP同時オープン、誕生日攻撃、UPnP / PCPは今回のブラウザーWebRTC構成には導入しません。ブラウザーから生TCPや任意UDPソケットを直接操作できないこと、Android/iOS/ブラウザー間で別のトンネル実装を保守する負担が大きいこと、TURNなしの制約を別の独自リレーで隠さない方針によります。

## 参考標準

- RFC 8445 - Interactive Connectivity Establishment (ICE): https://www.rfc-editor.org/rfc/rfc8445
- RFC 8838 - Trickle ICE: https://www.rfc-editor.org/rfc/rfc8838
- RFC 8835 - Transports for WebRTC: https://www.rfc-editor.org/rfc/rfc8835

この文書は設計方針です。STUNを複数登録しても、対称NAT同士やUDP遮断環境で直接接続が保証されるわけではありません。実際の成功率・IPv6候補選択・モバイル回線の挙動は、Galaxy A22・iPad Safari・Windowsブラウザーを別々の回線へ接続する実機試験で確認してください。
