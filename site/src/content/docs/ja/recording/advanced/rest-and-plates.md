---
title: 休憩とプレート
description: ライブの筋トレのワークアウトにおける休憩時間の選び方と数え方、忘れたワークアウトの見つけ方、重量に対するプレートの選び方。
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---
このページは、ライブの筋トレのワークアウトにある 2 つのことの裏側の数値、つまりセット間の休憩と、バーに付けるプレートについてです。

## 休憩

### 設定する

休憩は、設定するまで**オフ**です。1 つの種目、または 1 つの種目グループについて、メニューが {{fact recording.restPresetsSeconds}} 秒を出し、0 はオフを意味します。保存された値が一覧にない場合は、一覧に追加されます。休憩が動いているあいだは、15 秒刻みで変更できます。<!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

既定の休憩は **{{label recording.settings}}** の **{{label strength.equipment.group}}** にあり、種目を追加するたびに、それに与えられます。

### 前のワークアウトから読み取る休憩

前のセッションから始めるとき、Veloq は、セットのあいだに見える間隔から、取った休憩を計算します。**中央値**を取り、{{fact recording.inferredRestStepSeconds}} 秒刻みに丸め、{{fact recording.inferredRestSeconds.min}} から {{fact recording.inferredRestSeconds.max}} 秒の範囲に収めます。読み取れる間隔がなければ、休憩は未設定のままにします。

2 つの種目を交互に行い、その間の休憩の中央値が {{fact recording.supersetRestSeconds}} 秒未満なら、2 つの別々の種目ではなく、**スーパーセット**として戻ります。

### グループにした種目

スーパーセットやサーキットの種目は、セットごとに交互に行います。休憩は、種目のあいだではなく、ラウンドの終わりを待ちます。

### 忘れたワークアウト

開始、最後にチェックしたセット、休憩の開始のうち最新のものから {{fact recording.forgottenHours}} 時間が過ぎると、Veloq はその最新の時点でワークアウトを止めます。つけっぱなしのワークアウトが、丸 1 日を記録することはありません。その時点から {{fact recording.assumedSaveHours}} 時間後に自動で保存されますが、振り返り画面が表示されている間は保存されません。

### 休憩のアラート

休憩の終わりは、**{{label strength.nowBar.restOver}}** というタイトルの、システムの既定の音の通常のスケジュール通知です。アプリが動いているあいだは、タイマーが、スケジュールされたものの代わりにアラートを自分で表示します。通知が許可されている必要があります。アラートは、次のセットが始まったとき、種目が終わったとき、保存または破棄されたときに消えます。

スケジュールされた通知を届ける正確な瞬間はシステムが決め、Android は遅れて届けることがあります。Veloq はこれをエミュレーターでしか測っておらず、実機では測っていないので、アラートは、ストップウォッチではなく、きっかけとして使ってください。

## プレート

持っているものを、**{{label recording.settings}}** の **{{label strength.equipment.group}}**、**{{label strength.equipment.title}}** で一覧にします。**{{label strength.equipment.bars}}**、**{{label strength.equipment.plates}}**、**{{label strength.equipment.fixed}}** です。すると、フォーカスビューが、バーの両側のプレートを描きます。

### ステップ

重量をタップすると、1 ステップ動きます。ダンベルとケトルベルは 2 kg、それ以外は 2.5 kg、ポンドを使うなら 5 lb です。回数は 1 ずつ、ホールドは 5 秒ずつ動きます。<!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### 重量の作り方

Veloq は、次の順で選びます。

{{diagram plates-are-chosen}}

1. **固定の器具。** その重量のダンベルやケトルベルを持っていれば、プレートなしでそれを使います。両手のダンベルの種目には 2 つ、片側やケトルベルの種目には 1 つ必要です。
2. **その種目に合った種類のバー。** バーベルの種目は、まずあなたのバーベルを軽いものから使い、EZ バーを使うのは、どのバーベルでもその重量を作れないときだけです。EZ バーの名前が付いた種目は、その逆です。ダンベルの種目は、ダンベルのハンドルを使います。フォーカスビューには、バーとその重さが出ます。
3. **最少のプレート。** バーで同じ重量を作る方法のうち、プレートの枚数がいちばん少ないものを取り、その中で、重いプレートがバーの近くにくるものを取ります。

プレートは、同時に積まれるすべての側について数えます。2 つのダンベルには、2 つのハンドルと 4 つの側があるので、4 枚持っているプレートは、各側に 1 枚です。ペアのプレートは、1 本のバーの片側に 1 枚です。

重量は、マイクログラム単位の整数で比べ、許容差は {{fact recording.plateToleranceGrams}} g です。ポンドで入力して換算した重量が、それを作るプレートにちゃんと着地するだけの広さがあり、かつ、本物のプレート同士を取り違えない狭さです。

### 作れない重量

セットアップでその重量が作れないとき、Veloq は丸めません。フォーカスビューがそう伝え、プレートで作れる、その下でいちばん近い重量と、上でいちばん近い重量を示します。片側にしかなければ、存在するほうだけを示します。

**{{label strength.equipment.title}}** では、セットアップを**{{label strength.equipment.share}}**、**{{label strength.equipment.import}}**、**{{label strength.equipment.clear}}** することもできます。インポートは、今のセットアップを置き換えます。
