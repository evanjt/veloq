---
title: トレーニングを計画する
description: 今週でもほかの週でも計画し、振り返り、やったことを計画したことに割り当て、毎朝リマインダーを受け取る方法。intervals.icu のアカウントは不要です。
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Veloq のプランはあなたのものです。スマホで書き、週が思いどおりにいかなければ変え、やったことを、やるつもりだったことの横に並べます。すべて intervals.icu のアカウントなしで動きます。アカウントがあれば、intervals.icu と同期させることもできます。これはあとで決めることで、最後に説明します。

## 最初の1週間

Fitness タブを開き、カレンダーのページへ移ります。**{{label weekPlan.title}}** カードがその週です。ある日、たとえば火曜の **{{label weekPlan.add}}** をタップし、「イージーラン 45分」のように予定を打ち込みます。それで十分です。競技、時間、そのほかは、必要になったときのために **{{label weekPlan.more}}** の下にあります。

{{walk fitness-plan}}

**{{label plan.title}}** 画面は、同じ週を全画面の大きさで見られるものです。2つの入り口、上部の3つの数字、各行の意味は [Plan 画面](../the-plan-screen/)にあります。

## ふつうの週

たいていの週は、前の週に手を加えたものです。**{{label weekPlan.copy}}** は、以前の週の行、またはその週に実際にやったことを取り込みます。エントリーを長押しすると、明日、来週、または好きな日へ移せます。**{{label weekPlan.more}}** の下の **{{label weekPlan.repeats}}** は、ランやスイムのセッションを、毎週または隔週で繰り返すシリーズにします。

休みには専用のエントリーがあり、最初の日と最後の日を持ちます。まだ続いているあいだは、最後の日はありません。週にはメモと、時間、距離、負荷の目標も入れられます。目標はあなたが書いた数字です。Veloq はそれについて何も計算せず、何も埋めません。

## さかのぼる、先を見る

過去でも先でも、どの週も開けます。年数の制限はありません。**{{label weekPlan.previousWeek}}** と **{{label weekPlan.nextWeek}}** で1週間ずつ送るか、**{{label plan.weeks.switchWeeks}}** を開いて週を一覧で見ます。先月の週や何年も前の週も、今週と同じ手間で開けます。

Weeks では、**{{label plan.weeks.select}}** で週にチェックを入れ、**{{label plan.weeks.copy}}**、**{{label plan.weeks.move}}**、またはプランとして保存します。

## レースと、そこまでの週

**{{label weekPlan.addRace}}** は、ある日にレースを置き、どれほど大事かを文字で付けます。タップすると専用のシートが開き、あと何日かを数えます。**{{label plan.race.weeksBefore}}** は、Weeks をレースが下端に来る形で開くので、そこに向けた積み上げが上に見えます。

## 保存したワークアウトとプラン

Plan 画面上部のメニューにある **{{label planLibrary.title}}** には、スイムのセットや脚の日のように何度も使うワークアウトと、プランが入っています。プランは日付のない週の並びです。**{{label planLibrary.beginPlan}}** は、プランを月曜に始めるか、すでにプランにあるレースで終わらせるので、8週間の積み上げがレース週で終わります。プランを使うと、追加されるだけです。すでに書いた週が変わることはありません。

**{{label planLibrary.addFromFile}}** は、FIT、ZWO、MRC、ERG のワークアウトファイルを読み込み、何かが書かれる前にそれを見せます。

## プランを外に出す

上部のメニューにある **{{label plan.share.title}}** は、選んだ日々をカレンダーファイルかスプレッドシートとして書き出します。日のないエントリーは、スプレッドシートにだけ入ります。

## やったことを割り当てる

Veloq がエントリーのアクティビティを選ぶことはありません。エントリーにアクティビティが答えるのは、あなたがそう言ったときか、そのエントリーから記録を始めたときだけです。日や競技だけで照らし合わせることはありません。

そう言える場所は4つあります。

- エントリーから: その日を開き、**{{label weekPlan.chooseActivity}}** を選びます。
- アクティビティから: そのメニューに **{{label weekPlan.planRow}}** があり、エントリーに追加する、エントリーを変える、それをもとに新しいエントリーを始める、ができます。
- 記録のあと: 振り返りに **{{label recording.plan.row}}** の行があります。
- まとめて: Plan 画面上部のメニューにある **{{label weekPlan.assignTitle}}** は、何も答えていない過去のセッションとレースを並べます。その日に同じ競技のアクティビティが1つあれば、行がそれを名指ししますが、ボックスはすべて空で始まります。正しいものにチェックを入れ、**{{label weekPlan.assignButton}}** を押します。まとめた全体が1つの変更で、元に戻すも1つです。

何も答えていない過去のエントリーは、実績の列にダッシュが出ます。やり損ねたとは決して呼びません。

## 朝のリマインダー

設定の **{{label planReminder.pageTitle}}** ページにある **{{label planReminder.switch}}** は、オンにするまではオフです。オンにすると、その日に計画したセッションとレースを知らせます。何も計画のない日には、リマインダーは来ません。

スマホは次の 14 日分のリマインダーを持っています。14 日間 Veloq を開かないと、また開くまで止まります。ページのスイッチの下にもそう書かれています。リマインダーは **{{label planReminder.channelName}}** という1つのチャンネルなので、音やロック画面での表示は、スマホ自身の設定で自由に変えられます。

{{walk settings-plan-exchange}}

## ホーム画面で

Plan ウィジェットは今日を表示し、中サイズのウィジェットでは次の2日も表示します。行をタップすると、その日で Plan が開きます。設定のしかたは[ウィジェットとショートカット](../../recording/widgets-and-shortcuts/)にあります。

## intervals.icu と使う

intervals.icu のアカウントがあると、カレンダーのワークアウトが、あなた自身のエントリーと同じ週に描かれます。それを Veloq の中だけで移したり変えたりできます。自分のエントリーを intervals.icu と同期させるのは、**{{label planReminder.pageTitle}}** ページのスイッチ **{{label planExchange.switch}}** で、オンにするまではオフです。どちらも [Plan 画面](../the-plan-screen/)と[計画のやりとり](../../sources/exchanging-plans/)にあります。

アカウントがなくても、プランはまったく同じです。違うのは、描く受け取ったワークアウトがないことだけです。
