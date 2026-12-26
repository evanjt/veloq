---
title: 連携がうまくいかないとき
description: ページに表示される各メッセージの意味と、対処です。
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Connect のトラブルの多くは、3つのどれかです。スマホが開いていない、コードが古い、2つの端末がお互いを見つけられない。以下のメッセージは、ページとスマホに表示される言葉そのままです。

{{walk connect-read-errors}}

## ページとスマホ

| 表示 | 意味 | 対処 |
|---|---|---|
| **スマホで Veloq を開き、ロックを解除したままにしてください** | スマホが応答していません。 | Veloq を開いて、前面に出したままにします。ページは自動でつながります。 |
| **変更するには、スマホで Veloq を開いてください** | 読み取りはコピーや短い起動でできますが、変更にはアプリが前面にある必要があります。 | スマホで Veloq を開いて、もう一度操作します。 |
| **スマホが必要です** | そのページは、このコンピュータのコピーに入っていません。 | スマホで Veloq を開きます。 |
| スマホ側の **連携コードが無効か、期限切れです** | コードが{{fact link.pairingSeconds}}秒より古いか、すでに使われています。 | ページで新しいコードを取り、もう一度スキャンします。 |
| **スマホの Veloq を更新してください** | スマホがページの対応するバージョンより古いです。 | Veloq を更新して、ページを再読み込みします。 |
| **このページを再読み込みしてください** | スマホがページより新しいです。 | 再読み込みします。それでも変わらなければ、新しいページがまだ公開されていません。 |
| **このブラウザはスマホと連携できません** | ブラウザが接続を作れないか、キーを保持できません。 | 最新の Chrome、Edge、Firefox を使ってください。 |
| **このブラウザは連携を忘れました** | 保存されたデータが消去されました。 | もう一度スキャンします。 |

{{walk connect-phone-behind}}

## 連携済みなのに、ページが待っているとき

連携では、たいていの操作でスマホが開いている必要があります。コピーからの読み取りはスマホなしでできますし、プッシュ通知でスマホを数秒だけ起こして、変わった内容を取ってくることもできます。書き込み、取り込み、書き出しは、いつも Veloq が開いて前面にある必要があります。

iPhone では、起こす通知が届かなかった場合、代わりにタップするための通知が表示されます。

スマホ側で連携を解除したあとや、スマホがしばらく届かない状態が続いたときは、ページに **スマホに通知** が表示されます。これは、スマホに通知を表示するようヘルパーに頼むもので、その通知をタップすると Veloq が開きます。リクエストを送った時刻はページに表示されます。ヘルパーが出せる通知は、連携ごとに1日1回です。同じ日に2回目を押すと断られ、ページにもそう表示されます。

## 2つの端末がお互いを見つけられない

Veloq はデータを運ぶサーバーを使いません。端末どうしは、引き合わせるヘルパーを通じて出会い、そのあとは直接やり取りします。直接の経路ができなければ連携は動かず、代わりに通るリレーもありません。

- まず、両方を同じ Wi-Fi につないでください。ページがスマホに届かないときに出すアドバイスも同じです。
- **{{label remoteLink.title}}** の **{{label remoteLink.advancedTitle}}** で、**{{label remoteLink.directTitle}}** がオンになっているか確認します。初期設定ではオンです。そこにはスマホが応答するすべてのアドレスが表示され、それぞれに **{{label remoteLink.directAddressCopy}}** があります。
- VPN を使っていると、スマホのアドレスが複数になり、コンピュータから届くのはその一部だけになることがあります。ページが「スマホが応答しませんでした」と表示したときは、アドレスを入れる欄が出ます。スマホに表示されているアドレスを1つ入力すると、ページがすぐにそこへ接続します。`veloq` コマンドでは、同じアドレスを `--phone ADDR:PORT` で渡せます。
- 端末どうしを隔離する職場やゲスト用のネットワークでは、直接の経路が遮られます。
- モバイル通信のスマホから自宅のコンピュータにつなぐ場合は、まだ計測していないので、Veloq は動作を約束しません。

## 切れてしまった連携

連携は、{{fact link.idleDays}}日間つながらないと失効します。そのあとは、ページでもう一度スキャンが必要です。スマホの **{{label remoteLink.title}}** からブラウザを削除することもでき、その場合ページは連携し直すよう求めます。

手順は[コンピュータを連携する](../linking-a-computer/)にあります。
