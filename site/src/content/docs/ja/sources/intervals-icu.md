---
title: intervals.icu
description: intervals.icuでサインインすると何が入るか、どう最新に保たれるか、OAuthとAPIキーの違い。
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icuは、いちばん中身の多いソースです。Veloqに独自のアカウントはなく、トレーニングを保管するサーバーもありません。サインインは、スマートフォンのライブラリとあなたのintervals.icuアカウントをつなぎ、アクティビティがスマートフォンにコピーされます。

## 入るもの

アクティビティ、ウェルネス、フィットネスとフォーム、トレーニングカレンダー、プロフィールとゾーンです。フィットネス、疲労、フォーム、eFTPはintervals.icuが計算する数値なので、intervals.icuがなければ空欄のままです。新しいアクティビティは、intervals.icuがプッシュすると届きます。これにはOAuthでのサインインが必要です。

## サインインの2つの方法

- **OAuth**は、ふつうの方法です。intervals.icu自身のページでサインインし、Veloqはアクティビティ、ウェルネス、カレンダー、設定の読み取り権限を求めます。書き込み権限を求めるのは、最初の記録をアップロードしたくなったときだけです。やり取りは、アプリの秘密情報を持つけれどあなたのデータは持たない小さな中継を通ります。これで、intervals.icuがスマートフォンにアラートをプッシュできます。
- **APIキー**は、intervals.icuの設定からコピーするキーです。Veloqは、キーを保存する前にintervals.icuで確認します。プッシュのアラートは受け取れません。

どちらかからもう一方に切り替えるには、**{{label sources.title}}**の一覧からソースを開きます。どちらを使ったかは、ソースのページに表示されています。

{{gallery source-detail intervals}}

## あちらでアクティビティを削除したとき

intervals.icuで削除したアクティビティは、ほかのソースにも同じものがない限り、次の同期でスマートフォンから消えます。Veloqは、名前、競技、開始、距離、消えた理由を載せた履歴のエントリを残します。アクティビティがなくなったあとも、エントリは残ります。

## 外す

intervals.icuを外しても、そこから入ったアクティビティと数値はすべて残ります。OAuthでのサインインは、intervals.icu側でも終了するので、同じアカウントを使っているほかのスマートフォンはサインアウトされます。[ソースを外す](../removing-a-source/)を見てください。

ほかのソースにはない、このソースだけの機能は、[intervals.icuがなくても使えるもの](../advanced/without-intervals-icu/)にあります。
