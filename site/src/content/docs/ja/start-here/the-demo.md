---
title: デモ
description: 何かにサインインする前に、サンプルのライブラリで中を見て回れます。終わらせる方法もここにあります。
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

ログインも、ファイルの山もまだ渡したくないですか? **{{label login.tryDemo}}** を押すと、サンプルのアクティビティが入ったライブラリが開きます。地図、グラフ、フィットネスの数値、予定が入ったカレンダーがそろっているので、どの画面も中身のある状態で見られます。

アクティビティは、アプリに入っているサンプルデータで、どのアカウントのものでもありません。日付は今日を基準にしているので、いつ開いても、フィードは最近のものに見えます。

## デモとは何で、何ではないか

アプリを見るための方法です。アカウントは使わず、プロバイダーとも通信しません。何もアップロードせず、通知も送りません。デモの内容は何も保存されず、アプリを閉じると終わります。

あなた自身のデータを試す砂場ではありません。実際のアクティビティが入ったライブラリがすでにスマホにある場合、デモを始めると、そのライブラリが置き換わるので、先に確認が出ます。「いいえ」を選べば、何も変わりません。

デモの間は、**{{label demo.banner}}** のバナーが表示され、準備ができたときのための **{{label settings.leaveDemo}}** ボタンがあります。

## 終わらせる

Settings タブの一番上の行にある **{{label settings.account}}** を開きます。そのページの最後のカードが **{{label settings.leaveDemo}}** です。1 回だけ確認があり、そのあとサインイン画面に戻ります。

{{walk settings-account-leave-demo}}

そこからは、[どの入り口](../ways-in/)でも使えます。デモの上からサインインすると、サンプルのアクティビティは静かに消えます。
