---
title: Plan 画面
description: 1週間のプランとやったことを並べて見る画面。開き方、週への追加の仕方、ほかの週のコピーの仕方。
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Fitness タブでは、1週間のプランが **{{label weekPlan.title}}** カードとして表示されます。**{{label plan.title}}** 画面は、同じ週を全画面の大きさで見られるもので、計画したことと実際にやったことが並びます。

## 開き方

入り口は2つあります。

- **{{label plan.open}}**。**{{label weekPlan.title}}** カードの下端にあります。カードが表示している週が開くので、先にカードを別の週へ送っておけば、画面もそれに従います。
- Fitness タブ上部のメニューにある **{{label plan.title}}**。今週が開きます。

{{walk fitness-plan}}

## 3つの数字

画面の上部、週の日付の下に並びます。

- **{{label plan.planned}}** は、計画した時間の合計と、足せる時間があったエントリーの数です(数字の下のキャプションは、たとえば「4件中3件に時間あり」と読みます)。時間のないエントリーもエントリーとして数えられますが、何も足しません。
- **{{label plan.done}}** は、計画したかどうかにかかわらず、その週の **{{label plan.allActivities}}** の時間です。
- **{{label plan.target}}** はその週の目標です。すべての競技に共通する時間の目標 1 つは時間として表示されます。それ以外の目標の組み合わせは、その数を表示します。目標がない週はダッシュが出ます。

画面のどこでもダッシュは、どのソースもその数字を出していないという意味です。Veloq は推測で埋めません。

## 週のメモ

**{{label plan.weekNote}}** には、プランにある週の最初のメモが出ます。なければダッシュです。

## 日々

週の各日に行があり、エントリーが複数ある日は複数の行があります。エントリーには、競技、名前、そして **{{label plan.columnPlanned}}** と **{{label plan.columnDone}}** の2つの列が出ます。タップするとその日が開きます。

日のシートでは、記録がステップに沿って行われたエントリーに、ステップごとの行も1行ずつ付き、計画と実績が並びます。ステップ自身の言葉で書かれます。記録が届かなかったステップは **{{label activityDetail.planSteps.notReached}}** と読みます。採点も、チェックも、色づけもありません。

何も計画のない日にはプラスが出ます。タップするとその日にエントリーを追加できます。日のないエントリーは、最後の **{{label weekPlan.anyDay}}** の下に並びます。

エントリーの日が過ぎていて、ペアになったアクティビティがないときは、実績の列にダッシュが出て、**{{label plan.noActivityPaired}}** と読み上げられます。まだ先のエントリーには、まだ何も出ません。

日を開くと、各エントリーに小さな表が付きます。左が **{{label weekPlan.planned}}**、右が **{{label weekPlan.done}}** で、両者の間に差も、パーセントも、色もありません。行は **{{label plan.measureTime}}**、**{{label plan.measureDistance}}**、**{{label metrics.trainingLoad}}** で、ストレングスのセッションでは、さらに種目ごとに1行あり、計画したセット数と記録したセット数が並びます。どのソースも出していない数字は、推測ではなくダッシュです。何も計画のないエントリーでは、計画の列がなくなります。

**{{label plan.otherActivities}}** は、どのエントリーにも割り当てられなかった、あなたのやったことの数です。タップすると開きます。

今週の未実施のセッションには、**{{label weekPlan.start}}** の隣に **{{label weekPlan.placesRow}}** があります。開くと、25 km 以内から始まるあなた自身のルートとセクションが、そのセッションに合う順に、最大 10 件出ます <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->。1 行には、名前、長さ、距離、合う理由が収まり、予定の値がその場所の値の隣に並びます。**{{label weekPlan.placesAll}}**、**{{label weekPlan.placesFlat}}**、**{{label weekPlan.placesClimbs}}** で、その種類のセクションに絞れます。シートを開いても位置情報は求めません。電話がすでに持っている位置を使い、なければ普段の出発地の周りを探し、どちらを使ったかを表示します。位置を使わなかったときは **{{label weekPlan.placesNearMe}}** が出て、位置情報を尋ねることがあるのはこのタップだけです。ルートの行の **{{label weekPlan.startHere}}** は、そのルートをたどる設定で、そのセッションの記録を開き、記録のルート一覧は **{{label recording.routeOverlay.fitsPlan}}** から始まります。セクションは電話ではたどらないので、セクションの行にこのボタンはありません。

火曜のうちに、土曜の坂ダッシュの場所を決めましたか。行の **{{label weekPlan.placeChoose}}** は、そのルートまたはセクションをセッションに残し、日のシートでは **{{label weekPlan.placesRow}}** があった場所にその名前が出ます。選んだルートのあるセッションで **{{label weekPlan.start}}** を押すと、そのルートをたどる設定で記録が開きます。選んだ行には **{{label weekPlan.placeClear}}** と出て、選択を外せます。どちらの変更にも元に戻すがあります。選択はプランの一部なので、すべてのバックアップに入り、復元で戻ります。あとで退役したセクションや、再グループ化されて消えたルートは、表示されなくなるだけで、検出が戻せばまた現れます。

## レース

レースにはその文字が言葉で付きます。**{{label weekPlan.raceNoLetter}}** のあとに A、B、C のいずれかが続き、週、その日、Weeks に表示されます。文字のないレースは **{{label weekPlan.raceNoLetter}}** とだけ出ます。

レースをタップすると、その日ではなく、レース専用のシートが開きます。スタートラインまでを、あなた自身の今日から数えます。先なら日数、当日なら **{{label plan.race.today}}**、終わったあとは **{{label plan.race.past}}** です。その下に **{{label plan.race.date}}**、**{{label plan.race.startTime}}**、**{{label plan.race.distance}}**、**{{label plan.race.priority}}**、**{{label plan.race.goal}}**、**{{label plan.race.finish}}** が並び、見せるものができるまではそれぞれダッシュで場所を確保します。メモを書いていれば、そのメモも出ます。

**{{label plan.race.finish}}** は、レースにペアにしたアクティビティの時計の時間で、停止も含みます。スイム、バイク、ランのように分けて行ったレースは、各区間を足し合わせ、それぞれを **{{label plan.race.legs}}** の下に並べます。どれかの区間に時計の時間がなければ、フィニッシュタイムは推測せず、空欄のままです。

シートからできること:

- **{{label weekPlan.start}}** は、まだペアのない今週のレースの記録を始めます。
- **{{label weekPlan.chooseActivity}}** は、すでにやったアクティビティをレースにペアにします。
- **{{label weekPlan.edit}}** は、あなた自身のレースをエディターで開きます。ソースのレースは、そこでしか変えられません。
- **{{label plan.race.weeksBefore}}** は、Weeks をレースの週が下端に来る形で開くので、そこに向けた積み上げが上に見えます。

次のレースは、Weeks リストの先頭にも出ます。タップすると同じシートが開きます。

## エントリーの移動とコピー

自分のエントリーを長押しするとメニューが開きます。**{{label weekPlan.tomorrow}}**、**{{label weekPlan.nextWeek}}**、**{{label weekPlan.pickDay}}**、**{{label weekPlan.copyTitle}}**、**{{label weekPlan.remove}}** です。スクリーンリーダーでは、同じ選択肢が行のアクションとして読み上げられます。ソースから来たエントリーにはメニューがありません。intervals.icu のワークアウトは、次の節で述べるとおり、その日から Veloq の中だけで変えることはできます。

**{{label weekPlan.pickDay}}** と **{{label weekPlan.copyTitle}}** は、週を送れるシートと、その週の日々を開きます。確定する前に、シートはその日に何が入るか、新しいコピーがいくつで、すでにそこにあるエントリーと同じものがいくつかを伝えます。週をあふれさせる移動やコピーは、まるごと断られます。

## intervals.icu のワークアウト

コーチやトレーニングプランが intervals.icu に置いたワークアウトは intervals.icu のものなので、Veloq はそちらでは変えません。その日を開けば、実際に過ごしている週に合わせて、Veloq の中だけで曲げられます。

- **{{label weekPlan.standInMove}}** は、別の日に移します。木曜のインターバルを土曜のものにできます。
- **{{label weekPlan.standInChange}}** は、名前、時間、開始時刻、説明を変えます。
- **{{label weekPlan.standInHide}}** は、週から外します。

ワークアウトの下に、何が起きたかを示す行が出ます。たとえば「Veloq で変更済み。intervals.icu ではまだ火曜のままです。」のようにです。**{{label weekPlan.standInOriginal}}** は、あなたの変更を取り除き、intervals.icu にあるとおりのワークアウトを見せます。それぞれに専用の元に戻すがあり、隠したワークアウトもそれで戻ります。

変えたワークアウトは、置いた日で、週の数字に1回だけ数えられます。隠したワークアウトは、どの数字にも入りません。あなたの変更は Veloq とそのバックアップに保存されます。プランを intervals.icu と同期させていないあいだは、向こうへは決して送られません。見えている説明は、コーチ自身の説明にあなたの編集を重ねたもので、切り詰めたコピーではありません。

### プランを同期させているとき

Training plan ページの **{{label planExchange.switch}}** をオンにすると、ボタンは **{{label weekPlan.exchangeMove}}** と **{{label weekPlan.exchangeChange}}** になり、変更はここにすぐ表示されるとともに、intervals.icu にも送られます。隠すのは Veloq の中だけです。

スイッチがオンのときは、受け取ったワークアウトの日に **{{label planExchange.deleteAction}}** も出ます。まず **{{label planExchange.deleteTitle}}** の下で確認します。intervals.icu では削除したワークアウトを戻せず、向こうでほかの人が見ているかもしれないからです。**{{label planExchange.deleteConfirm}}** は、ここでワークアウトをすぐに隠し、数秒間、元に戻すを表示します。その間に元に戻せば、何も送られません。時間が過ぎると、Veloq は intervals.icu のワークアウトを削除し、ここでもずっと隠れたままになります。**{{label common.cancel}}** は何も書きません。

intervals.icu が断った場合、ワークアウトはカレンダーに残り、ここにまた描かれ、通知パネルがそう伝えます。向こうですでになくなっていたワークアウトは、そのままなくなります。

まだ実行していない削除は、バックアップには入りません。

Veloq は送る直前にイベントをもう一度読み、あなたが変えたフィールドだけを送ります。移動では、新しい開始と終了を、同じ日数だけずらして一緒に送ります。名前の変更では名前を送ります。タグ、色、添付ファイル、コーチの説明のそれ以外の部分はそのままです。intervals.icu があなたの変更を返してくれたら、ワークアウトは intervals.icu にあるとおりに表示されます。

あなたが変更してから、intervals.icu で同じフィールドをだれかが変えていた場合は、何も送られません。ワークアウトの下の行が両方で変わったと伝え、**{{label planExchange.useTheirs}}** か **{{label planExchange.keepMine}}** を選びます。ほかの人が作ったワークアウトは、向こうでも見えるので、名前や説明を変える前に確認を求めます。

Veloq の中に留まるものもあり、行がそう伝えます。

- ソースがロックしているワークアウト。ボタンは Veloq だけの名前のままです。
- 説明の編集のうち、そのあとで intervals.icu 側の説明が変わっていたもの。ほかの変更は送られます。
- あなたが差し替えたステップ。intervals.icu では、ステップは説明の中にあるためです。
- intervals.icu が断った変更。あなたが頼むまで再試行されません。

同期をオフにしていたあいだに行った変更や、復元で戻ってきた変更は、自動では送られません。その日に **{{label planExchange.sendChange}}** が出ます。

そのあとで intervals.icu がワークアウトを変えた場合は、その下の行がそう伝えます。変更したワークアウトから始めた記録は、intervals.icu のイベントにはリンクされません。やったことが、もう計画したことではないからです。

病気とけがのマークは、受け取ったとおりに表示され、変更も非表示もできません。

## 自分のエントリーと受け取ったエントリーが同じセッションのとき

自分でワークアウトを計画し、コーチが同じワークアウトを intervals.icu に置いたとします。自分のエントリーの日を開くと、**{{label weekPlan.sameAsPick}}** がその週に受け取ったセッションを並べます。1つを選ぶと、2つは1つとして描かれます。あなたのエントリーで、その下に「intervals.icu のセッション名と同じ」という行が付き、どちらに答えたアクティビティも引き受けます。intervals.icu には何も送られず、テキストも移動しません。

**{{label weekPlan.notTheSame}}** はその指定を取り消し、2つのエントリーがまた別々に描かれます。それぞれに専用の元に戻すがあります。この指定は Veloq とそのバックアップに保存されます。病気とけがのマークは、候補に出ません。

## セッションを繰り返す

エントリーのシートの **{{label weekPlan.more}}** の下にある **{{label weekPlan.repeats}}** で、セッションをシリーズにできます。**{{label weekPlan.repeatEveryWeek}}** か **{{label weekPlan.repeatEverySecond}}** を選び、追加したい曜日にチェックを入れ、週の数を送ります。シートは、追加するエントリーの数と最後の日付を伝えます。週をあふれさせる繰り返しは、まるごと断られます。

シリーズの各エントリーは独立していて、それぞれ自分のワークアウトを持つので、頼まないかぎり、1つを変えてもほかは変わりません。シリーズのエントリーでは、編集、移動、削除の標準は **{{label weekPlan.scopeOne}}** です。**{{label weekPlan.scopeLater}}** は、そのエントリーとそれ以降すべてに及び、先に何件変わるかを伝えます。それより前のエントリーはそのままです。

## 週をコピーする

**{{label weekPlan.copy}}** は、以前の週の行、つまりその週に実際にやったこと、または intervals.icu がその週に計画したセッションと日付つきのメモを、画面に出ている週に追加します。シートの上部で週を送れば、代わりに別の週に追加でき、元の週全体のセッションと日付つきのメモがコピーされます。計画されたセッションは、Veloq で変更または非表示にしたものも含め、ここで見えるとおりに、競技、名前、時間、距離、日がコピーされます。ステップはコピーされません。intervals.icu のアカウントがないと、この選択肢は出ません。

## 週を移動する

上部のメニューにある **{{label weekPlan.moveWeekTitle}}** は、画面に出ている週にあなたが書いたものすべてを、送り先の週へ移します。ただし、すでにアクティビティが答えたエントリーは移しません。

## intervals.icu とプランを同期させる

intervals.icu のアカウントがあると、設定の **{{label planReminder.pageTitle}}** ページに、スイッチが1つだけの **{{label planExchange.group}}** グループがあります。スイッチは **{{label planExchange.switch}}** です。オンにするまでオフで、オフのあいだ、あなたのエントリーは Veloq の中に留まります。

{{walk settings-plan-exchange}}

オンにすると、何かが送られる前に、**{{label planExchange.listTitle}}** と題した一覧が開きます。送られるエントリーを数え、**{{label planExchange.all}}** はこれから送るものにまとめてチェックを入れたり外したりします。各エントリーにそれぞれのボックスがあります。2種類は、それぞれ1行にたたまれています。**{{label planExchange.show}}** で開き、**{{label planExchange.fold}}** でまた閉じます。

- 過去のエントリー。チェックなしで始まります。
- スイッチがオフのあいだに変わったエントリー。チェックなしで始まります。

今日より前にペアにしたアクティビティがある場合は、その数を示す行がもう1行あり、そのボックスが、ペアも送るかどうかを決めます。**{{label planExchange.continue}}** は、チェックしたものでスイッチをオンにし、**{{label planExchange.notNow}}** はオフのままにします。

送られるのは、各エントリーの日、競技、言葉、時間、距離、ステップ、メモです。intervals.icu でそのカレンダーを見られる人には、これらが見えます。目標、休み、日のないエントリーは、決して送られません。すでに intervals.icu にあるセッションは、二重には送られません。

intervals.icu で2つの権限が必要で、1ページにまとめて求めます。カレンダーの書き込みと、アクティビティの書き込みです。カレンダーの書き込みがないと、スイッチはオフのままで、ページがそう伝え、何も送られません。アクティビティの書き込みがなくても、エントリーは送られますが、ペアは Veloq に留まり、**{{label planExchange.allow}}** がもう一度権限を求めます。個人の API キーは、最初から両方を持っています。

スイッチの下の1行が、現状を伝えます。最後に送った時刻、待っているエントリーの数、またはオフのあいだにすでに intervals.icu にあるエントリーの数です。スイッチをオフにすると送信は止まり、すでに intervals.icu にあるものはそのままです。

### 日のシートの各エントリー

日を開くと、あなた自身の各エントリーに、現状を伝える行があります。

- **{{label planExchange.line.onIntervals}}**: 送信済みで、両側で同じです。
- **{{label planExchange.line.waiting}}**: まだ送っていません。
- **{{label planExchange.line.changedHere}}**: 送ったあとに Veloq で変えました。**{{label planExchange.sendChange}}** で送ります。
- **{{label planExchange.line.changedOnBothBare}}**: 両側で変わっていて、相手側のバージョンが表示されます。**{{label planExchange.useTheirs}}** は intervals.icu のバージョンを採り、**{{label planExchange.keepMine}}** はあなたのものを残して送ります。
- **{{label planExchange.line.removedThere}}**: intervals.icu から外されました。エントリーは Veloq に残り、**{{label planExchange.sendAgain}}** で向こうに戻します。
- **{{label planExchange.line.refusedBare}}**: intervals.icu が断りました。理由が付いていれば、それも出ます。**{{label planExchange.sendChange}}** でもう一度試します。
- **{{label planExchange.line.stays}}**: チェックしていないため送られていません。理由があれば添えられます。過去のエントリー、日のないエントリー、目標、まだ続いている休み、または Veloq だけにあるものです。

ここでは、何も当て推量では送られません。エントリーが送られるのは、あなたがスイッチをオンにしてチェックを入れたあとか、そのあとに作ったときだけです。

## 週を並べ替える

上部のメニューにある **{{label plan.arrange.menu}}** は、あなた自身の各エントリーを、並べ替えられる行にします。ハンドルをほかの日へドラッグします。画面の上端か下端の近くで押さえておくと、そちらへスクロールします。または上下の矢印をタップして、1日ずつ動かします。文字サイズが大きくなるとハンドルはなくなり、矢印が残ります。ソースのカレンダーから来たエントリーは、ここでは動きません。

**{{label plan.arrange.title}}** がバーの代わりに出ます。**{{label common.done}}** を押すまで何も書かれません。押すと、週全体が1つの変更として送られ、元に戻すも1つです。**{{label common.cancel}}** と戻るはモードを抜けますが、何か動かしたあとは先に確認します。並べ替えているあいだにエントリーが変わったり消えたりしたら、何も動かず、メッセージがそのエントリーを名指しします。

## 過去の週を割り当てる

画面上部のメニューにある **{{label weekPlan.assignTitle}}** は、どのアクティビティも答えていない過去のセッションとレースをすべて、4週間ずつ開きます。**{{label weekPlan.assignLoadMore}}** で、さらにさかのぼります。

その日に同じ競技のアクティビティがちょうど1つだけあり、その競技のほかの未回答のエントリーがその日にないときは、行がそのアクティビティを名指しします。ボックスはすべて空で始まり、チェックを入れて **{{label weekPlan.assignButton}}** を押すまで、何も割り当てられません。**{{label weekPlan.assignSelectAll}}** は、候補にチェックを入れ、ほかはそのままにします。選べるアクティビティが複数ある行は **{{label weekPlan.assignChoose}}** と出て、一覧を開きます。近くに何もないエントリーは、出てきません。

バッチ全体が1つの変更で、元に戻すも1つです。ページを開いているあいだに、どれかのエントリーかアクティビティが答えられた場合は、何も割り当てられず、ページがどれかを伝えます。

## バー

画面の下端にあり、週が変わっても動きません。

- **{{label weekPlan.previousWeek}}** と **{{label weekPlan.nextWeek}}** は、1週間ずつ送ります。
- **{{label weekPlan.thisWeek}}** は、今週に戻ります。すでに今週にいるときは薄く表示されます。
- **{{label weekPlan.add}}** は、新しいエントリーを始めます。

変更のあと、上部のメニューにその元に戻すが出て、押すと元に戻ります。

## 保存したワークアウトとプラン

上部のメニューにある **{{label planLibrary.title}}** は、また使うつもりのものを保管します。リストは2つあります。

**{{label planLibrary.workouts}}** には、保存したワークアウトがすべて、持久系とストレングスをいっしょに、最後に使ったものを先頭に並びます。タップするとそのビルダーが開きます。長押しすると、名前の変更、複製、削除ができます。保存したワークアウトを変えても、週が書き換わることはありません。各エントリーが自分のコピーを持っているからです。これから来るエントリーがまだ古いものを持っているときは、Veloq が更新を申し出て、過去のエントリーと回答済みのエントリーはそのままにします。

ワークアウトの下の **{{label planLibrary.addFromFile}}** は、FIT、ZWO、MRC、ERG のワークアウトファイルを1つ読み込み、何かが書かれる前にそれを見せます。ステップバー、ステップの数、競技、そしてステップのワークアウトでは持てない、ファイルが述べている内容(画面上のメッセージなど)です。競技の書かれていないファイルでは、ラン、ライド、スイムのどれかを選ぶよう求められます。ZWO や MRC ファイルの目標は FTP に対するパーセントのままで、ERG ファイルや、ワット指定の FIT ファイルでは、ワットのままです。**{{label planLibrary.addToDay}}** は、選んだ日に置き、**{{label weekPlan.saveForReuse}}** は、日なしで保存したワークアウトに保管します。それぞれ1つの変更で、専用の元に戻すがあります。記録されたアクティビティは **{{label planLibrary.fileOpenImport}}** へ、ストレングスのファイルはストレングスのインポートへ回されます。512 KB を超えるファイルや、ワークアウトが持てる数より多いステップのファイルは、理由とともに断られます。

**{{label planLibrary.plans}}** には、保存したプランがあります。作るには、Weeks で **{{label plan.weeks.select}}** をタップし、週にチェックを入れて、**{{label planLibrary.saveAsPlan}}** をタップします。プランに入るのは、週のコピーに入るものと同じで、日つきのセッションとメモです。レース、休み、目標、週のメモ、ペアにしたアクティビティ、リンク、繰り返しは入りません。各ワークアウトはまるごと入るので、あとでワークアウトがどうなっても、プランは保存したときのままです。

保存したプランは、日付なしの「8週のうち2週目」のように、週として開きます。エントリーは、ほかのエントリーと同じシートで編集します。変わるのはプランだけで、あなたのカレンダーは変わりません。

**{{label planLibrary.beginPlan}}** が尋ねるのは1つだけです。月曜に始めるか、すでにプランにあるレースで終わるか。たとえば、ハーフマラソンへの8週間の積み上げは、レース週で終わります。埋める各週について、何を追加し、何がすでにあるかを一覧にします。追加するだけです。すでにその週にあるものと同じエントリーは入れず、週があふれそうなら何も書かず、その週を名指しします。プラン全体は、元に戻す1回で外れます。

保存したプランを削除しても、そこからすでに追加したエントリーは残ります。Veloq には、あらかじめ用意したプランはありません。
