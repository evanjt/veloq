---
title: リンクが送るもの
description: スマホとコンピューターのあいだで何が行き来するか、途中の各ヘルパーに何が見えるか、リンクしたデバイスに何が許されるか。
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---
Connect には、ライブラリを持つサーバーがありません。ページ、`veloq` コマンド、Python パッケージは、どれも 2 つのデバイスのあいだの 1 本の暗号化されたチャンネルでスマホと話します。このページでは、ほかに何が関わり、それぞれに何が見えるかを挙げます。

{{diagram linking-a-computer}}

## リンクの設定

コンピューターが招待を表示します。{{fact link.pairingSeconds}} 秒間有効な QR コードです。スマホがそれをスキャンし、何かが共有される前に、そのデバイスに何を許すかを尋ねます。

次に双方が、招待の秘密を持っていることを証明します。証明は、その秘密を鍵にして、送り手の役割と双方の証明書フィンガープリントに対して計算する HMAC-SHA256 です。そのため、一方のために作られた証明が、もう一方のものとして通ることはありません。続いて双方が相手のフィンガープリントを保存し、一致しない証明書を拒否するので、リレーにいる第三者がどちらの代わりにもなれません。手入力のコードは QR コードより弱いものです。QR コードの秘密はリレーが決して見ない 32 のランダムなバイトですが、コードは 60 ビットで、しかもリレーはそれが指す部屋を知らされます。そのため、部屋と秘密を取り出す前に Argon2id でコードを引き伸ばし、推測 1 回ごとのコストを高くしています。リレーがコードを割り出した場合は、そのペアリングに限り、どちらかの代わりになれてしまいます。

秘密は、証明が正しくても誤っていても、最初の 1 回で使い切りになります。リンクは、最後の接続から {{fact link.idleDays}} 日間続き、接続のたびに更新されます。

## 誰に何が見えるか

| ヘルパー | 見えるもの | 決して見えないもの |
|---|---|---|
| リレーの部屋（`{{fact hosts.relay}}`） | オファー、アンサー、接続の候補、さよならの合図、そして部屋が開いているあいだの両側のアドレス | ライブラリのデータはすべて。チャンネルは 2 つのデバイスのあいだで暗号化されています |
| ウェイクの記録 | ウェイクキー、スマホのプッシュトークン、そのプラットフォーム、有効期限、最近のウェイクの時刻 | 名前、アクティビティ、あなたが誰か |
| プッシュサービス | ウェイクが送られたこと。iPhone では固定の文言「A linked browser is asking to connect」 | デバイス名やデータ |
| STUN サーバー（`{{fact hosts.stun}}`） | アドレスの問い合わせ 1 回 | それ以外のすべて |
| `veloq.fit` | 静的なページが取得されたこと。訪れるたびにページのコードも提供する | リンクで送られたもの。ただしホストが乗っ取られた場合は別で、ライブラリを読むコードを書くのはホストです |

`veloq.fit/connect` のページはリリースからビルドされ、毎日確認されます。デプロイのたびに、すべてのファイルの SHA-256 を並べた署名付きの一覧が書かれ、毎日のジョブが公開中のページを読み戻して、違いがあれば失敗にします。これでページが変わったことは見つかりますが、変更を防ぐものではなく、特定のブラウザーにだけ出されたページは見逃します。ホストをまったく信頼したくなければ、自分のコンピューターからページを配信する `veloq connect` を使ってください。

部屋には 2 つのピアが入り、3 つ目が加わると最も古いものが押し出されます。受け付けるメッセージは 4 種類で、メッセージの大きさと各ピアが送れる数に上限があり、10 分で閉じるので、ほかのものを流すパイプにはなりません。

ページのコンテンツセキュリティポリシーが届くのは、ページ自身、ヘルパーサーバー、マップと標高のタイルのホストだけで、それ以外には届きません。

同じネットワークにあるスマホとコンピューターは、リレーをまったく使わずに接続でき、その接続は **{{label connectPage.connection.pathDirect}}** と表示されます。インターネットをまたぐ場合は **{{label connectPage.connection.pathInternet}}** です。リレーが引き合わせた接続は、その後どの経路を通っていても、**{{label connectPage.connection.setUpRelay}}** で設定されたと表示します。リレーが渡すのは設定だけです。**{{label remoteLink.howRelay}}** データを中継することはないので、2 つのデバイスが直接の経路を作れなければ、リンクは動きません。

## スマホを起こす

リンクしたブラウザーは自分のコピーを持っていて、Veloq が開いていなくても、変わったものを送るようスマホに頼むことがあります。これはプッシュで、ウェイクキーとスマホのプッシュトークンは、リンクが続くあいだワーカーが持ちます。1 つのリンクには、静かなウェイクが 1 分に 2 回と 1 時間に 6 回、目に見えるウェイク（タップする通知）が 1 日に 1 回までと制限があります。プッシュがスマホを待つのは、最長 1 分です。

スマホは数秒間だけ応答し、読み取りしかしません。書き込みには Veloq が目の前で開かれている必要があります。リンク経由の変更は、あなたに見えるものであるべきだからです。スマホがロックされているときの書き込みは拒否され、ページはスマホで Veloq を開くよう伝えます。コンピューターが接続しているあいだは、スマホの画面はついたままです。

## リンクしたデバイスにできること

各リンクには 4 つの権限があり、作成時にスマホで設定し、その後は **{{label remoteLink.title}}** で変更します。読み取りは常に付与されます。編集、インポート、削除はスイッチで、削除は初期状態でオフです。

| 権限 | できること |
|---|---|
| 読み取り | ライブラリの読み取りとエクスポート、自分のリンクの終了 |
| 編集 | 名前の変更、除外、設定とセクションの変更 |
| インポート | アクティビティファイルの取り込み |
| 削除 | セクション、ラベル、筋トレのワークアウトの削除 |

権限に関わらず、アクティビティを削除するメソッドはありません。メソッドの集まりは、[リンクの API リファレンス](/api/)に載っている {{fact link.methodCount}} 個で、プロトコルは {{fact link.protocol}} です。

1 本の接続が同時に抱えられる問い合わせは 16 件で、それ以上には **busy** を返し、すべての一覧は 1 ページずつ読み取られます。

スマホで各接続の隣に出る国は、アプリ内の表から調べるので、外部のサービスには問い合わせません。おおよその値で、そのアドレスブロックが最初に割り当てられた場所を示します。
