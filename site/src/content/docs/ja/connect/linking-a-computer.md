---
title: コンピューターをリンクする
description: コードを1回スキャンすると、ブラウザからライブラリを読めます。両側でタップするもの、聞かれること、元に戻す方法。
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connectは、ライブラリ自体はスマートフォンに置いたまま、コンピューターのブラウザにライブラリを表示します。最初に必要なのがリンクの手順です。1分で終わり、アカウントを作る必要もありません。

## コンピューターで

最新のChrome、Edge、Firefoxで**veloq.fit/connect**を開きます。ページにQRコードと3つの手順が表示されます。

{{walk connect-link}}

## スマートフォンで

設定の**{{label settings.groupKeeps}}**を開き、**{{label remoteLink.title}}**を選びます。

{{walk settings-linked-devices}}

**{{label remoteLink.link}}**をタップします。カメラが**{{label remoteLink.scanTitle}}**として開くので、コンピューターのコードに向けてください。スマートフォンが受け付けるコードは{{fact link.pairingSeconds}}秒間だけで、1回しか使えません。待っている間、ページは新しいコードを描き直します。使用済みのコードや古くなったコードは受け付けられません。

## 聞かれること

何かを共有する前に、ブラウザに何を許すかをスマートフォンが尋ねます。ライブラリの読み取りは常に許可されます。ほかはスイッチで、ブラウザが求めた権限の分だけ表示され、ページはそのすべてを求めます。編集と取り込みは最初からオン、削除は最初はオフです。

- **{{label remoteLink.allowEdit}}**: 名前や設定、セクションの変更を許します。
- **{{label remoteLink.allowImport}}**: アクティビティのファイルの取り込みを許します。
- **{{label remoteLink.allowDelete}}**: セクション、筋トレのワークアウト、ラベルの削除を許します。アクティビティを削除する権限はありません。

**{{label remoteLink.confirm}}**をタップするとリンクし、**{{label remoteLink.decline}}**をタップすると中止します。ブラウザは、Windows上のChromeのように、メーカーとシステムの名前で表示されます。あとから名前を変えられます。

リンクができたあと、スマートフォンから、Veloqが通知を送ってよいかを聞かれることがあります。Veloqを開いていないときに、リンクしたブラウザが変更点をスマートフォンに尋ねるための仕組みです。

コンピューターをリンクした1日後に、スマートフォンがそのコンピューターの名前とリンクした日を載せた通知を1件出します。タップすると、そのコンピューターのページが開き、そこに{{label remoteLink.remove}}があります。コンピューターを外すと、この通知は取り消されます。

## 見えるもの

リンクしたブラウザは、与えた権限の範囲でライブラリのあらゆるものを読めて、読んでいる間は、誰が読んでいるかがスマートフォンに表示されます。Veloqのサーバーにコピーは残りません。初期設定では、スマートフォンが手元にないときでも開けるように、ページはブラウザーにコピーを保管します。コピーは同じブラウザーの保存領域にある鍵で暗号化されているため、そのコンピューターのアカウントとディスクと同じ程度にしか守られません。そのブラウザーを使える人なら誰でも読めます。共用のコンピューターでは、1 回だけリンクするか、コピーをオフにしてください。アカウントメニューには、何も保管しないためのスイッチがあります。リンクを通るものの詳細は、[リンクが送るもの](../advanced/what-the-link-sends/)にあります。

## 続く期間

リンクは、接続のないまま{{fact link.idleDays}}日たつと失効し、接続するたびに更新されます。毎週使うコンピューターはリンクされたままです。1シーズン放っておいたコンピューターは、あらためてスキャンが必要です。

## リンクを外す

どちら側からでも終わらせられます。

- コンピューターでは、アカウントメニューを開いて**{{label connectPage.unlink}}**を選びます。スマートフォンが接続中なら、スマートフォン側からも外すかどうかを尋ねるボックスが出ます。そうでなければ、リンクが失効したときにスマートフォンがブラウザを外すか、スマートフォンで自分で外します。どちらの場合も、ページは鍵とコピーを消去します。
- スマートフォンでは、**{{label remoteLink.title}}**を開き、端末を選んで**{{label remoteLink.remove}}**を選びます。ページは、次にスマートフォンにつながったときか、リンクが失効したときに、コピーを消去します。

どちらの方法でも、スマートフォンのデータは何も削除されません。

外したコンピューターは、一覧の最後にある**{{label remoteLink.removedTitle}}**に移り、そのコンピューターが行った変更も一緒に残ります。名前は、**{{label remoteLink.removedClear}}**をタップしない限り、最大{{fact link.removedKeepDays}}日間残ります。そのコンピューターが行った削除、取り込み、書き出しも、同じく{{fact link.removedKeepDays}}日間残ります。

## リンクできないとき

[リンクができないとき](../when-the-link-does-not-form/)を見てください。
