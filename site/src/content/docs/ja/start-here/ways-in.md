---
title: はじめ方
description: アクティビティを Veloq に取り込むすべての方法と、それぞれで得られるもの。
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

最初の画面は、何も保存しないサンプルのライブラリ **{{label login.tryDemo}}** から始まり、そのあと入口がいくつか並びます。どれも行き着く先は同じ、スマホの中のライブラリで、違うのは、それを新しく保つ仕組みです。ソースはあとから追加できるので、最初の選択で一生が決まるわけではありません。

## 始め方

**{{label login.startRecord}}** は、記録画面で空のライブラリを開きます。アカウントは要らず、すべての記録はスマホの中に残ります。

**{{label login.loginWithIntervals}}** は、いちばん機能が充実した入口です。新しいアクティビティが自動で届き、ウェルネスの数値、予定のカレンダー、intervals.icu 独自の数値も付いてきます。Veloq が求めるのは、アクティビティ、ウェルネス、カレンダー、設定の読み取り権限です。書き込み権限は、最初の記録をアップロードしようとしたときにはじめて、あらためて求めます。コードの交換は `auth.veloq.fit` を通ります。アプリの秘密情報を持つだけで、あなたのデータは何も持たない小さな中継です。ネットワークが必要です。まだアカウントがありませんか。**{{label login.createAccount}}** で、intervals.icu の登録ページが開きます。

**{{label login.startWithoutAccount}}** は、登録するものが何もない入口です。空のライブラリが開き、ファイルの取り込みに進むので、すでにあるものを持ち込めます。そこから先は、セクション、ルート、フィットネス、バックアップ、記録など、スマホの中で全部動きます。あきらめるのは、新しいアクティビティが自動で届くことだけです。ライブラリに流れ込むものがないからです。

**{{label login.startGarmin}}** は、Garmin のキーのページへ案内するシートを開き、貼り付けたキーを受け取ります。intervals.icu のアカウントは要りません。Garmin からアクティビティとウェルネスが届き、Veloq はアプリを開いたときに新しいものを確認します。

各ボタンの下には、その始め方で得られるものと、通知が来るタイミングが書いてあるので、得るものと諦めるものを見比べて選べます。Veloq 自身のアカウントはありません。ソースはあとからいつでも追加も削除もでき、ライブラリは残ります。

ヘルスストアから始める入口は、それがあるスマホにだけ表示されます。ライブラリを開いたあと、そのストアへのアクセスを求めます。

## Garmin と intervals.icu を一緒に

**{{label login.startBoth}}** は、まず intervals.icu でサインインし、次に Garmin のキーのシートを開きます。キーは intervals.icu のサインインの隣に追加され、置き換えることはないので、intervals.icu のプッシュ通知とカレンダーはそのまま使えます。**{{label login.garminSheetSkip}}** を押せば Garmin はあとに回せて、ソースの Garmin コネクターから、好きなときに追加できます。

| データ | intervals.icu | Garmin のキー | 両方 |
| --- | --- | --- | --- |
| アクティビティ | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| ウェルネス | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| カレンダー | {{label login.compareKindCalendar}} | なし | {{label login.compareKindCalendar}} |
| 通知 | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## ファイルを取り込む

アカウントなしで始めると、**{{label importCollection.title}}** に着きます。設定の **{{label settings.groupKeeps}}** からも開けます。

{{walk settings-import}}

FIT、GPX、TCX のファイル(それぞれ gzip 圧縮も可)とそのアーカイブを、1 回の選択でまとめて、またはフォルダごと取り込めます。フォルダやアーカイブの中では、zip、7z、tar のアーカイブと、gzip、bzip2、xz、Zstandard のファイルを、入れ子になっていても開き、名前が間違っているときは中身を見て判断します。ライブラリにすでにあるファイルはスキップされます。Veloq はアカウント全体のエクスポートも読み込めます。ほかのアプリから Veloq に共有された、または Veloq で開いたファイルも、どんなアーカイブに入っていても、同じ流れで取り込まれます。

## パソコンから

**{{label login.importFromComputer}}** は、**{{label login.otherWays}}** の下にあり、これもアカウントなしで始まりますが、開くのは **{{label remoteLink.title}}** です。パソコンのブラウザをスマホにリンクして、アクティビティを送れます。そのページは[接続](../../connect/)にあります。

{{walk settings-linked-devices}}

## そのほかのサインイン方法

**{{label login.otherWays}}** の下には、復元とキーがあり、**{{label login.startBoth}}**、パソコンからの取り込み、**{{label login.createAccount}}** と並んでいます。

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** は、Veloq のバックアップからライブラリを戻します。[バックアップとプライバシー](../../data/)を参照してください。
- **{{label login.useApiKey}}** は、intervals.icu の開発者設定からコピーしたキーでサインインします。Veloq は保存する前に intervals.icu で確認します。OAuth がうまく動かないときの入口で、代わりにプッシュ通知は使えません。

ヘルスストアのない端末には、ヘルスストアから始める入口は出ません。Health Connect や Apple Health は、あとから **{{label settings.account}}** で追加してください。

## すでにライブラリがありますか

サインアウトしても、ライブラリはスマホに残ります。同じアカウントでもう一度サインインすれば、元の状態から再開できます。
