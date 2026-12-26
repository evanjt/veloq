---
title: データを削除する
description: サインアウト、このスマートフォンのライブラリの削除、それぞれで何が残るか。
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

操作は3つあります。ライブラリを削除するのは、最後の1つだけです。

{{gallery library-actions signed-in}}

## {{label sources.remove}}

ライブラリからソースを1つ外します。intervals.icu、Garminのキー、取り込んだファイル、スマートフォンのヘルスストアが対象です。そのソースがもたらしたアクティビティと数値はすべてライブラリに残り、セクション、記録、ヒートマップにも引き続き数えられます。確認画面には、止まるもの(Veloqを閉じている間の予定ワークアウト、アップロード、アラートなど)が書かれています。intervals.icuを外すと、intervals.icu側でのVeloqのアクセスも終わることがあり、確認画面にもそう書かれます。

## {{label settings.signOut}}

サインインに使ったソースからサインアウトします。ほかに接続しているソースがなければ、アクティビティ、セクション、設定はスマートフォンに残るので、同じアカウントへのサインインし直しは速く、ネットワークがなくても使えます。

ほかのソースが接続されている場合、サインアウトは、{{label sources.remove}}と同じように、サインインに使ったソースを外します。ライブラリはほかのソースで開いたままで、確認画面にそのソースの名前が出ます。

## {{label settings.deleteLibrary}}

サインアウトして、このスマートフォンのライブラリを削除します。元に戻せません。実行する前に、4つに分かれた一覧が表示されます。

- 再びサインインしたときに戻るもの。intervals.icuのアクティビティや、そこから見つかったセクションなど。
- 完全に削除されるもの。アクティビティへの変更、ラベル、しきい値、ゾーン、セクションの名前と編集、バックアップの設定、バックアップのリカバリーキー、ペアリングしたセンサー、筋トレのセッション、リンクしたブラウザなど。
- スマートフォンに残るもの。スマートフォンで記録したアクティビティ。
- フォルダ、サーバー、Google Drive、iCloud Driveにすでに保存されているバックアップ。削除してもそのまま残ります。一覧にこれが載るのは、バックアップがそれらのどこかにあるときだけです。

真ん中の部分をよく読んでください。大事なのはそこです。先にコピーが欲しければ、確認画面からバックアップを先に取れて、そのあともう一度確認されます。フォルダ、サーバー、Google Drive、iCloud Driveにすでにバックアップがあり、リカバリーキーを入力し直して確かめていない場合は、代わりに**{{label alerts.disconnectAndClearShowKey}}**が先に案内されます。削除する前にキーを保存してください。スマートフォンはキーを忘れてしまい、ほかの場所に置いたバックアップは、保存しておいたコピーでしか開けません。バックアップの中身と保存先を確かめるには、**{{label backup.title}}**を見てください。

{{walk settings-backup}}

## 届かないもの

フォルダ、サーバー、Google Drive、iCloud Driveにすでに置いたバックアップは、置いた場所に残ります。Google Driveからサインアウトしても、バックアップはそこに残り、Veloqは、あなたがGoogleアカウント側で削除するまで、そのアカウントの連携先一覧に載ったままです。連携を削除するか、Driveの設定で非表示のアプリデータを削除すると、バックアップが消えます。それらは、置いた場所で削除してください。

私たちが持っているデータはごくわずかで、サインイン用のプロキシと、お使いの端末のプッシュトークンだけです。削除を依頼する方法は[Veloqのデータを削除する](/delete-data/)にあります。
