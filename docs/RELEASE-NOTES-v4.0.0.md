# Remote Camera Web3 v4.0.0

## 主な修正

- Offerより先に届いたAndroid側ICE候補を返信チャンネル・セッション単位で保留し、PeerConnection作成後に適用。
- SDP Answer / ICE候補のAbly送信失敗をログだけで放置せず、再試行後に該当セッションを回収。
- AndroidのPeerConnection作成から45秒以内にDataChannelが開かない場合は失敗扱いにし、古いViewerを閉じる。
- 最後のViewerが切断・失敗したらAudioTrack、PeerConnectionFactory、AudioDeviceModule、EGLを解放。
- Android監視停止と進行中Offerを停止ガード・RTCロックで直列化。
- Web側はPeerConnectionだけでなくDataChannelのopenまでハンドシェイク監視を継続。
- Webの非同期SDP処理で古いセッションへICE候補を適用しないよう再確認。

## 変更しない仕様

- Ably Pub/Subはペアリングとシグナリング用途。
- 接続後の操作はWebRTC DataChannel。
- メディア通信はSTUN-onlyの直接P2P。TURN/SFUは追加していません。
- GAS API互換バージョンは3.11.0のまま。今回の修正はWebとAndroid APKが対象で、既存GASデプロイやSheetsスキーマの更新は不要です。

## 既知の制限

TURNなしのため、学校・企業・ホテルなどでUDPやNAT越えが制限されると接続できない場合があります。srflxはSTUNで発見された通常のICE候補で、それ自体はエラーではありません。

GitHub Actionsでの自動テストとAPKビルドは、Galaxy A22 5Gでのマイク解放や学校ネットワークでのP2P接続を証明しません。実機での切断・再接続・マイクプライバシー表示の確認は必要です。
