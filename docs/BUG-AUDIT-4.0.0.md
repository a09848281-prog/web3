# Remote Camera Web3 v4.0.0 — 50項目コードレビュー

## レビューの範囲と判定方法

対象はWebクライアント、Bookmarklet、AndroidのAblyシグナリング、WebRTC/ICE、RTCリソース管理、Foreground Service、既存テストです。

この文書の50項目は、すべてを実機で再現したという意味ではありません。項目を次の3種類に分けています。

- **コードで確認した欠陥**：ソースの実装から問題の経路を特定できたもの。v4で修正した項目は「修正済み」。
- **条件付きリスク**：実装に制約や失敗経路があり、ネットワーク・タイミング・ブラウザーなどの条件次第で問題になるもの。
- **実機検証項目**：ソースレビューだけでは合否を決められず、実端末・実ネットワークで確認が必要なもの。

## A. コードで確認した欠陥（1〜20）

| No. | 対象 | 指摘 | 影響・対応 |
|---:|---|---|---|
| 1 | Android / Ably ICE | Offer処理をコルーチンへ渡す一方、ICEは直ちに処理していたため、Offer処理が返信先を登録する前のICEが破棄され得た | 初回ICEを失い接続失敗。**v4修正：Offer前ICEを返信先別キューへ保持** |
| 2 | Android / RTC生成 | ICE到着時にRTCエンジンがまだnullの場合、候補を保存せず破棄していた | Offer直後の候補が欠落。**v4修正：PeerConnection生成まで保留** |
| 3 | Android / セッション分離 | Offer前の候補をセッションID・返信チャンネルと結び付ける一時保存がなかった | 別Viewer候補の混入・候補欠落リスク。**v4修正：sessionIdとreplyChannelを保持** |
| 4 | Android / ICE保留 | Offer前候補の有効期限・上限・後片付けがなかった | 古いシグナリング状態が残り得る。**v4修正：30秒期限、128件上限、終了時消去** |
| 5 | Android / ICE保留 | 保留候補をPeerConnection生成後、Remote Description適用前に渡す調整がなかった | 早着候補を安全に受け渡せない。**v4修正：RTC側キューに移送** |
| 6 | Web / ICE送信 | ローカルICE候補のAbly publishに再試行がなかった | 一時的なAblyエラーで候補が欠落。**v4修正：最大3回再試行** |
| 7 | Android / ICE送信 | Android側のICE publish失敗が通知ログだけで、セッションを失敗処理へ進めなかった | 片側候補が欠けたまま接続待ち。**v4修正：最大3回再試行後にセッションを終了** |
| 8 | Android / SDP Answer | AnswerのAbly publishに失敗してもログ表示だけでPeerConnectionが残った | Web側が「接続要求中」のまま残る。**v4修正：失敗セッションとして回収** |
| 9 | Android / RTCタイムアウト | ICEがCHECKINGのまま、DataChannelが開かないケースを終了する専用タイムアウトがなかった | Viewer・マイク関連リソースが残る。**v4修正：45秒でViewerを終了** |
| 10 | Web / ハンドシェイク | PeerConnectionがconnectedになるとDataChannelのopen前でもタイマーを解除していた | 制御チャネルが開かないのに接続中扱い。**v4修正：両方が成立するまで監視** |
| 11 | Android / Offer失敗 | 同期的なOffer処理失敗で、最後のViewerが消えてもMedia停止だけでFactory/ADM/EGLを解放しない経路があった | AudioDeviceModuleが残り得る。**v4修正：releaseIdleResourcesで一括解放** |
| 12 | Android / Viewer切断 | 最後のViewer切断時はstopMedia中心で、AudioDeviceModuleのreleaseまで行わない経路があった | Androidのマイク入力装置が残る可能性。**v4修正：最後のViewerでADMも解放** |
| 13 | Android / AudioTrack | AudioTrack破棄前に明示的なdisableを行っていなかった | 停止順序が不明瞭。**v4修正：disable後にdispose** |
| 14 | Android / セッション失敗 | Offer開始時のcatch経路でSESSION_FAILED通知がなく、Service側のViewer記録が残る可能性があった | 再接続時の古いViewer情報。**v4修正：SESSION_FAILEDを通知** |
| 15 | Android / 送信キュー | ICE送信失敗後もキューを継続し、失敗したセッションを確実に回収しなかった | 古い候補が残る。**v4修正：送信失敗時にSessionを終了** |
| 16 | Android / Service停止 | Service停止と非同期Offer処理が競合し、停止中にRTCを作成する可能性があった | 待機停止後にマイク・カメラが再起動。**v4修正：stoppingガードとRTCロック** |
| 17 | Android / Service終了 | 停止・解除・破棄処理でRTCを共通ロックの外から破棄する経路があった | Offer生成とdisposeが競合し得る。**v4修正：disposeAllRtcSessionsへ集約** |
| 18 | Android / RTC参照 | Service内のRTC参照が複数のコルーチンから読み書きされる一方、参照自体の可視性を明示していなかった | 古い参照を見る可能性。**v4修正：rtcをvolatileに変更** |
| 19 | Android / 再接続後始末 | 失敗・切断後に保留ICEや返信先情報をまとめて消去する保証が不足していた | 古いセッション情報が残り得る。**v4修正：失敗・hangup・stopで消去** |
| 20 | Web / 非同期Answer | setRemoteDescriptionの待機中にセッションが切り替わっても、古いPeerConnectionへ候補を適用し得た | 再接続時の古い処理が混入。**v4修正：await後にPeerConnection/sessionIdを再確認** |

## B. 条件付きリスク・実装上の制約（21〜40）

| No. | 対象 | 指摘・制約 | 想定される影響 |
|---:|---|---|---|
| 21 | Web / 受信ICE | Remote ICEの保留上限は128件 | 異常に大量の候補が届くと上限超過候補は処理されない |
| 22 | Web / 送信ICE | Offer送信前のローカルICE保留上限は128件 | 候補が異常に多い端末・ネットワークで一部欠落し得る |
| 23 | Android / 受信ICE | PeerConnection内の保留候補にも128件上限がある | 大量候補やシグナリング滞留時に候補が欠落し得る |
| 24 | Web / ICE終了 | candidate=nullのend-of-candidates通知をWeb側で送っていない | 候補収集完了を相手側が明示的に把握できない |
| 25 | Android / ICE診断 | onIceGatheringChangeの処理が空 | ICE収集の開始・完了をログで追いにくい |
| 26 | Android / ICE候補削除 | onIceCandidatesRemovedの処理が空 | ネットワーク変更時に候補削除・再収集の追跡が難しい |
| 27 | Android / ICE追加失敗 | addIceCandidateがfalseを返す場合、ログ中心の処理 | 候補不受理をUIから把握しにくい |
| 28 | Web / 切断 | 切断通知のAbly publishを待つ経路がある | ネットワークが固まるとローカル後始末が遅れる可能性 |
| 29 | Ably / メッセージTTL | シグナリングメッセージの有効期間が30秒 | 学校ネットワークや端末負荷で配送が遅いと期限切れになる |
| 30 | Web / マイク権限 | Viewer接続開始時にgetUserMediaでPC側マイクを取得する | 視聴のみでもViewer側PCのマイク権限が必要 |
| 31 | Web / 自動再接続 | 再接続時にローカルViewerのマイクストリームを保持する経路がある | Viewer端末側でマイクのアクセス表示が継続することがある |
| 32 | Android / マイク | AndroidのAudioTrackはOffer処理開始時に有効化される | 接続が完成する前からマイクアクセスが始まる可能性。45秒タイムアウト後に解放される設計だが、実端末確認が必要 |
| 33 | Android / マイクOFF | setEnabled(false)は送信トラックの無効化であり、AudioDeviceModuleの物理入力停止と同義ではない | マイクOFF表示中もOSのマイク使用表示が続く可能性 |
| 34 | Android / 音声設定 | stopMediaでmicrophoneEnabledをtrueへ戻す | 次回接続時にマイクがONへ戻る挙動を利用者が予期しない場合がある |
| 35 | Android / Foreground Service | 待機Serviceでもcamera・microphoneのForeground Service typeを宣言 | Androidバージョンによる権限・プライバシー表示の差を実機確認する必要 |
| 36 | Android / AudioDeviceModule | release処理で例外が起きた際はログ記録後に続行する | 端末固有のAudioRecord解放失敗を実機で検知する必要 |
| 37 | WebRTC / NAT | STUNのみ・TURNなしのため、対称NATやUDP遮断環境では直接接続できない | 学校・企業・ホテル・一部モバイル回線で失敗し得る |
| 38 | WebRTC / 候補選択 | host以外のsrflx/prflxが選ばれることがある | 候補タイプだけで接続異常と判断できない。選択候補ペアと疎通を併せて診断する必要 |
| 39 | WebRTC / ネットワーク変更 | Wi-Fi/モバイル変更時は新しい接続を作り直す設計 | NATマッピングが変わるため、切替直後は再接続が必要 |
| 40 | マルチViewer | 同時接続は最大3Viewerで、端末ごとにPeerConnectionを管理する | 同時Offer・同時切断・1台だけ異常な場合のリソース解放を試験する必要 |

## C. 実機で合否を決める検証（41〜50）

| No. | 検証項目 | 合格条件 |
|---:|---|---|
| 41 | Galaxy A22 5Gで最後のViewer切断 | Androidの緑色マイク表示が消え、カメラ使用表示も消えて待機に戻る |
| 42 | DataChannel開通前にOfferを中断 | 45秒以内にRTC・AudioDeviceModuleが解放される |
| 43 | AblyでICEをOfferより先に配送する試験 | 候補が失われず、同じセッションのPeerConnectionへ適用される |
| 44 | Ably配送を遅延・再送する試験 | 期限切れ候補や重複候補が別セッションへ混ざらない |
| 45 | 学校ネットワークでのsrflx候補ペア | 選択された候補タイプ・UDP/TCP・IPv4/IPv6と接続成否を記録できる |
| 46 | 自宅Wi-Fiで複数回の切断・再接続 | 待機停止なしで連続再接続でき、古いViewerが残らない |
| 47 | Wi-Fiからモバイル通信への切替 | 旧セッションが解放され、新しいP2Pセッションが再確立する |
| 48 | 学校・ホテル・企業系ネットワークのUDP制限 | 失敗時にタイムアウトし、待機へ復帰して再試行可能な状態になる |
| 49 | 3Viewer同時接続で1Viewerだけ切断 | 残り2Viewerが維持され、切断した1Viewerのリソースだけ解放される |
| 50 | APKマイクOFF・ONの繰り返し | アプリ表示、実際の音声送信、Androidプライバシーダッシュボードが一致する |

## v4.0.0で修正した中心項目

今回の再接続問題に直接関係する修正は、項目1〜20のうちv4修正と表示した項目です。特に、Offerより先に来るICE候補を捨てないこと、DataChannelが開く前の接続を45秒で回収すること、最後のViewer退出時にAudioDeviceModuleまで解放することを優先しました。

## 残る制約

このリリースでもTURNは追加していません。したがって、srflx候補で接続できた学校ネットワークと、自宅ネットワークでの再接続成功は別のNATマッピング・候補ペアに依存します。すべてのネットワークで接続できる保証はありません。

また、GitHub ActionsのテストとAPKビルドは実際のAndroidマイク解放や学校ネットワーク上のNAT越えを証明しません。項目41〜50は、Galaxy A22 5G・iPad/PC・学校/自宅/モバイル回線で確認して完了とします。
