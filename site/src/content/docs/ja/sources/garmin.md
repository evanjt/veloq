---
title: Garmin
description: Garmin Connect で作ったキーで、Garmin のアクティビティとウェルネスを読み込みます。単独でも、intervals.icu と並べても使えます。
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Garmin のアクティビティの中には、intervals.icu に届かないものや、データが欠けた状態で届くものがあります。Garmin のキーがあれば、Veloq が Garmin から直接読み込めます。最初のアクティビティまでさかのぼってすべてと、ウェルネスが入ってきます。

## キーを作る

キーは Garmin Connect で作ります。Veloq の Garmin シートにそのページへのリンクがあり、貼り付けたキーを受け取って、Garmin が受け付けたか、最後まで正しくコピーされているか、アクティビティを読めるかをすぐに知らせます。キーはスマホに残り、送られる先は Garmin だけです。Garmin の利用規約の範囲内でお使いください。

## 単独で、または intervals.icu と並べて

intervals.icu のアカウントは要りません。intervals.icu にもサインインした場合、キーはその隣に追加され、置き換えることはないので、intervals.icu のアラートとカレンダーはそのまま使えます。intervals.icu にないアクティビティは、ライブラリに残り、一覧にも表示されますが、フィットネスの数値は変わりません。両方に同じ日のアクティビティがあるのにほとんど一致しないときは、ソース一覧が、各アクティビティが二重に表示されるかもしれないと警告します。

## 更新のタイミング

Garmin はプッシュ通知を送りません。Veloq は、アプリを開いたときと更新したとき、そしてバックグラウンドで取りに行きます。そのため、今朝のアクティビティは、終わった瞬間ではなく、アプリを開いたときにはそろっています。最初の取得は 1 か月ずつさかのぼるので、少し時間がかかることがあります。バックグラウンドジョブにあるそのページで一時停止でき、再開すると、届いた月の続きから進みます。一時停止は解除するまで続き、更新しても解除されません。実行をキャンセルすると、一時停止せずに、いま動いている取得だけが終わります。Garmin がキーを拒否した場合は、ページに「Garmin のページを開く」が出るので、そこで置き換えてください。詳しくは[同期のしくみ](../advanced/how-sync-works/)にあります。

## 外す

Garmin を外すと、スマホからキーが削除され、取り込んだアクティビティはすべて残ります。もう一度つなぐには新しいキーが必要です。古いキーは、Garmin 側で削除するまで Garmin で有効なままです。Garmin で削除したアクティビティは、Veloq からは消えません。[ソースを外す](../removing-a-source/)を参照してください。
