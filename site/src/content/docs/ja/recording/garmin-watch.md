---
title: Garmin ウォッチ
description: Garmin ウォッチに Veloq の画面を入れる方法、ウォッチが持つプラン、ワークアウトをステップごとにたどること、iPhone では代わりに何ができるか。
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Garmin ウォッチは、Veloq と一緒にあなたのプランをたどれます。Veloq の画面は、ウォッチ自身のアクティビティ画面にあるデータフィールドなので、Garmin はいつもどおりアクティビティを記録します。Veloq が受け持つのは、画面上のプラン、ステップ、セクションです。リンクには Android のスマホが必要です。iPhone の場合は [iPhone では](#on-an-iphone) へ進んでください。

ウォッチの筋トレ側、つまりセットと休憩は、[筋トレ](../strength-workouts/)にあります。ここでは繰り返しません。

## 画面を追加する

Veloq がウォッチに画面を追加したり、そこでアクティビティを始めたりすることはできません。それができるのはウォッチだけです。フィールドは Garmin Connect からインストールします。ウォッチはアクティビティごとにデータ画面を持っているので、Veloq の画面を使いたい競技ごとに1回ずつ追加します。

1. ウォッチでアクティビティ(ストレングス、ラン、バイク)を開き、その設定を開きます。
2. データ画面を選び、画面を追加します。
3. そのフィールドの1つを Veloq のフィールドにします。
4. アクティビティを始め、その画面までスクロールします。Veloq と出て、そのあとあなたのプランが出ます。

ストレングス、ラン、バイクの順に行います。メニューの名前は機種によって少し違うので、ウォッチの説明書と照らし合わせてください。**{{label remoteLink.title}}**、続いて **{{label garminWatch.title}}** を開くと、画面があいさつを済ませた競技は、設定済みと表示されます。

{{walk settings-linked-devices}}

## ウォッチが持つもの

ウォッチは、今日を含む次の {{fact recording.watchPlanDays}} 日間の、まだ答えのないセッションとレースを、最大 {{fact recording.watchPlanEntries}} 件まで持ちます。日つきのエントリーが先で、日のないエントリーが最後です。メモと休みは、決して送られません。

ウォッチは自分の日付を持っています。スマホが近くになくても、日が変われば明日のエントリーが今日のものになるので、朝には一覧が正しいままです。

プランがウォッチに送られるのは、**{{label garminWatch.watchPlan.switch}}** がオンのときだけです。ページには、ウォッチが確認したものと、新しい版が待っているかどうかが出ます。スイッチをオフにすると、ウォッチは持っていたものを捨てます。

## エントリーをたどる

ウォッチでアクティビティを開き、そのメニューを開いて **Plan** を選びます。一覧には、そのアクティビティの競技のエントリーが、今日のものを先頭に並びます。1つ選ぶと、画面がそのステップをたどります。

- 時間のステップはアクティビティのタイマーで進み、距離のステップは距離で進みます。どちらもないステップは、あなたを待ちます。
- LAP で次のステップへ進みます。待っているステップでは、LAP で終わらせます。
- アクティビティを一時停止すると、ステップの時計も一緒に止まります。画面には Paused と出ます。
- メニューから、ステップを飛ばす、1つ戻る、たどるのをやめる、ができます。

アクティビティを記録するのは Garmin です。Veloq ではありません。

## アクティビティが戻ってきたら

ウォッチは、たどったエントリーをアクティビティに書き込みます。アクティビティが Veloq に届くと、そのエントリーと結びつき、エントリーは完了と表示されます。エントリーが見つからないときや、2つが一致するときは、何も結びつかず、アクティビティはペアのないままです。[予定ワークアウト](../planned-workouts/)で説明しているとおり、自分でエントリーに渡してください。

## セクションを選ぶ

**{{label garminWatch.title}}** ページの **{{label garminWatch.sections.listTitle}}** には、ウォッチが持つセクションが、それぞれのベストタイムとともに並びます。より新しいベストがウォッチへの送信を待っているときは、その行に出ます。各行には **{{label garminWatch.sections.alwaysInclude}}** と **{{label garminWatch.sections.leaveOut}}** があります。常に含めたセクションは最初に送られます。除外したセクションは送られません。もう一度選択をタップすると、そのセクションは Veloq に任せる状態に戻ります。選択はバックアップに入り、サインアウトで消えます。

## 設定

**{{label garminWatch.title}}** ページの **{{label garminWatch.settings.title}}** に、3 つの設定があります。ウォッチが確認するまで、**{{label garminWatch.settings.waiting}}** と表示されます。

- **{{label garminWatch.settings.show_sections}}** は、ラン中のセクションのオンとオフを切り替えます。
- **{{label garminWatch.settings.buzz_finish}}** は、ゴールでウォッチを振動させます。
- **{{label garminWatch.settings.buzz_rest}}** は、休憩が終わるときにウォッチを振動させます。

ほかの 2 つの設定は別の場所にあります。

- **{{label garminWatch.watchPlan.switch}}** は **{{label garminWatch.title}}** ページにあり、プランをウォッチに送ります。
- **{{label planReminder.vibrateSwitch}}** は **{{label planReminder.pageTitle}}** ページにあります。ステップごとにウォッチを震わせ、スマホも震わせます。

## 最新に保つ

**{{label garminWatch.watchPlan.updates}}**。今はこういう仕組みです。ウォッチは、アクティビティが開いているときにスマホの声を聞きます。閉じたままのウォッチ画面が更新されることを、Veloq は約束しません。

<a id="on-an-iphone"></a>

## iPhone では

プランは、ウォッチの Veloq の画面には届きません。そこには Android のスマホが必要です。やりとりをオンにすると、intervals.icu が対応しているウォッチにワークアウトを送れます。これは intervals.icu で設定します。**{{label planReminder.pageTitle}}** ページにそう書かれていて、やりとりのスイッチもそこにあります。

{{walk settings-plan-exchange}}
