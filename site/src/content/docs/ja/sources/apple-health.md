---
title: Apple Health
description: iPhone の Apple Health から、ワークアウトと、希望すればウェルネスも取り込む。
sidebar:
  order: 4
translatedFrom: 0c90fa1fb0e31cb62a27f20948f328ce1c0b1476
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---
iPhone では、Apple Health はそれ自体がひとつのソースです。時計やほかのアプリのワークアウトが入っていて、Veloq はそれらを、ルート、心拍、パワー、ケイデンス、速度、距離とあわせてライブラリに読み込みます。

## 追加する

アカウントページの **{{label sources.title}}** の一覧から、**{{label feed.emptyLibrary.addSource}}** で Apple Health を追加します。Veloq は、スマホに尋ねる前にまずあなたに確認します。Apple Health のデータの封印されたコピーが、あなたが選んだバックアップ先に送られることがあり、そこにあるものはバックアップキーなしでは読めません。そのあと、スマホがどの種類のデータを共有するか尋ねます。許可を減らしてもかまいません。Veloq は許可されたものだけを読みます。

{{gallery sources-screen held}}

## ウェルネスは2つ目のスイッチ

ワークアウトはソースと一緒に入ってきます。ウェルネス、つまり安静時心拍、HRV、睡眠、体重、歩数は、ソースのページにあるスイッチで取り込みます。多くの人は、すでに Garmin や intervals.icu から受け取っているからです。オンにすると、Apple Health は、ウェルネスの日の値を取れるソースのひとつになり、順位は intervals.icu、Garmin、Health Connect の次です。順番は [Which figure wins](../advanced/which-figure-wins/) にあります。

## ワークアウトを削除する

Veloq は読むだけで、書き戻しはしません。ヘルスケアアプリでワークアウトを削除すると、Veloq からも消えます。ただし、Veloq 側で何か追加していた場合は残ります。ソースを外す場合は別で、ワークアウトはすべて残ります。

[removing a source](../removing-a-source/) を見てください。
