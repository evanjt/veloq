---
title: intervals.icu
description: intervals.icuでサインインすると何が入るか、どう最新に保たれるか、OAuthとAPIキーの違い。
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icuは、いちばん中身の多いソースです。Veloqに独自のアカウントはなく、トレーニングを保管するサーバーもありません。サインインは、スマートフォンのライブラリとあなたのintervals.icuアカウントをつなぎ、アクティビティがスマートフォンにコピーされます。

## 入るもの

アクティビティ、ウェルネス、フィットネスとフォーム、トレーニングカレンダー、プロフィールとゾーンです。カレンダーは丸ごと読まれ、スマホに保存されます。Veloq がそこへ何を、いつ送り返せるかは、[計画のやりとり](../exchanging-plans/)にあります。フィットネス、疲労、フォーム、eFTPはintervals.icuが計算する数値なので、intervals.icuがなければ空欄のままです。新しいアクティビティは、intervals.icuがプッシュすると届きます。これにはOAuthでのサインインが必要です。

## 天気

アクティビティの気温、体感温度、風は、intervals.icu がそのアクティビティについて持っている天気です。intervals.icu がアクティビティと一緒に送り、Veloq はほかのものと一緒にコピーします。Veloq は天気のサービスに問い合わせることはなく、天気を得るために位置や時刻を送ることもありません。intervals.icu に天気がないアクティビティには、何も表示されません。

アクティビティの Conditions カードは、気温が intervals.icu のものであるとき、**{{label activity.stats.weatherFromIntervals}}** と書きます。端末のものと印が付いた気温は、記録自身のセンサーのもので、カードもそう書きます。

バックグラウンドジョブのページは、同期とダウンロードについて同じことを伝えます。**{{label backgroundJobs.page.source.weather}}** です。[バックグラウンドジョブ](../../data/background-jobs/)をご覧ください。

## サインインの2つの方法

- **OAuth**は、ふつうの方法です。intervals.icu自身のページでサインインし、Veloqはアクティビティ、ウェルネス、カレンダー、設定の読み取り権限を求めます。アクティビティの書き込み権限を求めるのは、最初の記録をアップロードしたくなったときで、カレンダーの書き込み権限を求めるのは、**{{label planExchange.switch}}** をオンにしたときです。サインインのときに求めるのは、読み取り権限だけです。やり取りは、アプリの秘密情報を持つけれどあなたのデータは持たない小さな中継を通ります。これで、intervals.icuがスマートフォンにアラートをプッシュできます。
- **APIキー**は、intervals.icuの設定からコピーするキーです。Veloqは、キーを保存する前にintervals.icuで確認します。プッシュのアラートは受け取れません。

どちらかからもう一方に切り替えるには、**{{label sources.title}}**の一覧からソースを開きます。どちらを使ったかは、ソースのページに表示されています。

{{gallery source-detail intervals}}

## あちらでアクティビティを削除したとき

intervals.icuで削除したアクティビティは、ほかのソースにも同じものがない限り、次の同期でスマートフォンから消えます。Veloqは、名前、競技、開始、距離、消えた理由を載せた履歴のエントリを残します。アクティビティがなくなったあとも、エントリは残ります。

## 外す

intervals.icuを外しても、そこから入ったアクティビティと数値はすべて残ります。OAuthでのサインインは、intervals.icu側でも終了するので、同じアカウントを使っているほかのスマートフォンはサインアウトされます。[ソースを外す](../removing-a-source/)を見てください。

ほかのソースにはない、このソースだけの機能は、[intervals.icuがなくても使えるもの](../advanced/without-intervals-icu/)にあります。
