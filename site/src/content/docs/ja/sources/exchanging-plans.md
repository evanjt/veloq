---
title: intervals.icu との計画のやりとり
description: Veloq が intervals.icu のカレンダーから何を受け取るか、そこで何を変えられるか、何が送られ、何が Veloq に留まり、何が失われるか。
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

intervals.icu のアカウントにはカレンダーがあります。Veloq はそのすべてを読み、スマホに保存し、あなた自身のプランの横に表示します。自分のエントリーをそのカレンダーに送るのは別の手順で、オフになっています。オンにするまで、カレンダーに向けてスマホから出ていくものは何もありません。

## 受け取るもの

カレンダーのイベントは、種類を問わずすべて受け取り、まるごと保存します。ふだんの同期では、{{fact sync.calendarDaysBack}} 日前から {{fact sync.calendarDaysOn}} 日先までをすべて読みます。1日に1回は、カレンダー全体の索引も読むので、どの年のイベントも保持されます。intervals.icu からなくなったイベントは、先の日には描かれなくなり、Veloq はその中身を残します。アクティビティのある過去の日には描かれたままで、**{{label activity.places.status.goneUndated}}** と印が付きます。

受け取りは、スイッチがオンでもオフでも同じで、intervals.icu には何も書きません。

## 各種類がどうなるか

| intervals.icu では | Veloq では | ここで変更 | Veloq から送信 |
|---|---|---|---|
| ワークアウト | セッション | できる | する |
| レース A、B、C | 文字付きのレース | できる(文字も) | する |
| メモ | その日のメモ、または週のメモ | 言葉と日 | する |
| 休暇 | その日々にわたる休み | 言葉と日 | する |
| 病気、けが | 病気またはけがの印、ロック | できない | 決してしない |
| 目標 | 計画と実績の横 | できない | 決してしない |
| シーズン開始、プラン | 目印と、その週々に付くプランの名前 | できない | 決してしない |
| フィットネスとしきい値の設定 | その日の1行 | できない | 決してしない |
| そのほかの種類 | その名前と日 | できない | 決してしない |

「決してしない」の種類は、受け取ったとおりに保存され、送信で変わることはありません。Veloq が知らないものは、保存されますが表示されません。

## 受け取ったイベントで変えられること

受け取ったイベントでは、**{{label weekPlan.standInMove}}**、**{{label weekPlan.standInChange}}**、**{{label weekPlan.standInHide}}** は Veloq の中だけを変えます。元のものは残り、**{{label weekPlan.standInOriginal}}** で戻ります。これらの選択はスマホに保存され、バックアップにも入ります。

スイッチがオンなら、受け取ったイベントへの変更を intervals.icu に送ることもできます。送るのはあなたが変えたフィールドだけで、intervals.icu で変えられる場所に限ります。

| イベント | 移動 | 名前 | 言葉、ステップ、時間 | 削除 |
|---|---|---|---|---|
| Veloq が作ったもの | できる | できる | できる | できる |
| intervals.icu であなたが作ったもの | できる | できる | できる | 先に確認 |
| ほかの人が作った、ロックされていないもの | できる | 先に確認 | 先に確認 | 先に確認 |
| 向こうでロックされているもの | できない | できない | できない | できない |
| 目標、シーズン、プラン、設定、病気やけが | できない | できない | できない | できない |

送信できないところでは、変更は Veloq に留まり、日のシートがその理由を伝えます。たとえば **{{label planExchange.line.locked}}** です。

受け取ったイベントを intervals.icu で削除するときは、先に確認し、向こうでは元に戻せないことを伝えます。削除はタップの {{fact plan.exchangeUndoSeconds}} 秒後に送られるので、それまでは元に戻すが使えます。送られたあとで元に戻すを使うと、エントリーは Veloq に戻り、新しいイベントとして改めて intervals.icu に送られます。

## Veloq に留まるもの

- Veloq の中だけと印を付けたエントリー。
- 目標と、まだ終わりのない休み。
- 日のないエントリー。
- スイッチをオンにしたときにチェックを入れなかった過去のエントリー。
- スイッチがオフのあいだに Veloq で変えたもの。チェックを入れるか、その日のシートから送るまで。
- 受け取ったイベントへの変更やペアのうち、intervals.icu が受け付けないもの。

## オンにする

スイッチは、**{{label planReminder.pageTitle}}** の **{{label planExchange.group}}** グループにある **{{label planExchange.switch}}** で、intervals.icu のアカウントがあるときだけ出ます。

{{walk settings-plan-exchange}}

オンにすると、**{{label planExchange.listTitle}}** と題した一覧が開きます。まだ intervals.icu にイベントのないエントリーがすべて、それぞれボックス付きで並びます。過去のエントリー、スイッチがオフのあいだに変えたエントリー、今日より前に作ったペアは、それぞれ1行にたたまれ、チェックなしで始まります。復元のあとのように、すでに intervals.icu にあるエントリーは、そのイベントと結びつけて比べられ、1行で数えられます。

各エントリーについて送られるのは、日、競技、言葉、時間、距離、ステップ、メモです。intervals.icu でそのカレンダーを見られる人には、これらが見えます。1日に送れるのは最大 {{fact plan.exchangeDayLimit}} 件です。それを超えたものは断られ、その理由がエントリーに出ます。

### 2つの権限

**{{label planExchange.continue}}** は、intervals.icu の1ページを開き、2つの権限をまとめて求めます。

| 権限 | 何のためか | 断った場合 |
|---|---|---|
| カレンダーの書き込み | あなたのエントリーと変更を送るため | スイッチはオフのままで、理由を伝える1行が出ます。何も送られません |
| アクティビティの書き込み | ペア、つまりどのアクティビティがどのエントリーに答えたかを送るため | エントリーは送られます。ペアは Veloq に留まり、**{{label planExchange.allow}}** がもう一度求めます |

サインインで求めるのは読み取りの権限だけです。個人の API キーは最初から両方の権限を持っていて、ページは出ません。サインインが、スマホがすでに持っているより少ない権限を求めることはありません。

## ペア

ペアとは、あるアクティビティがあるエントリーに答えたという、あなた自身の申告です。送られるのは、エントリーが intervals.icu にあり、アクティビティもそこにあるときだけです。スイッチより前に作ったペアや、復元したペアは、一覧でチェックを入れたときだけ送られます。intervals.icu ですでに違うように設定されているペアが、置き換えられることはありません。Veloq で外したペアは、intervals.icu では外されず、Veloq では外れたままです。

## 両側で変わったとき

- 違うフィールドは合わせられます。あなたが触れていないフィールドへの intervals.icu での変更は取り込まれ、あなたが変えたフィールドは送られます。
- 過去のエントリー、ペアのあるエントリー、ロックされたエントリーが、同期で変わることはありません。その日のシートが intervals.icu で変わったことを伝え、**{{label planExchange.useTheirs}}** を示します。
- 両側で同じフィールドが変わったときは、Veloq はあなたのものを送り、相手のものを保持します。日のシートが両方を表示し、**{{label planExchange.useTheirs}}** か **{{label planExchange.keepMine}}** で答えます。
- メモとステップに1バイトも違わず分け直せない言葉は、作り直しません。まるごと保持されます。
- 時間のステップから出す時間のように、intervals.icu が自分で計算するフィールドは、Veloq は送らず、取り込みもしません。

## イベントが intervals.icu からなくなったとき

向こうでイベントが削除されたエントリーは、Veloq では場所を保ったまま、**{{label planExchange.line.removedThere}}** と表示されます。**{{label planExchange.sendAgain}}** を選ばないかぎり、再び送られることはありません。1回の同期でなくなったと見つかったイベントが {{fact plan.exchangeBrake}} 件を超えると、それらについての同期は止まります。何も適用されず、通知パネルの1件が確認を求めます。あなた自身が行った削除は別に数えられ、止められることはありません。

## オフにする

スイッチをオフにすると、すべての送信が止まります。Veloq は、送ったものをどうするかを尋ねます。

- **そのまま残す。** イベントは intervals.icu に残ります。リンクはすべて休止するので、スイッチをまたオンにすると、それらを結びつけて比べ、何も二重には送りません。
- **Veloq が追加したものを削除する。** Veloq はそれらのイベントを id で削除し、ほかには何もせず、それからオフにします。ほかの場所で作られたイベントには決して触れません。状況の行が、削除の残りを数え下げます。どちらの場合も、すべてのエントリーは Veloq に残ります。

## 復元のあと

復元のあと、新しいライブラリで、別のアカウントのもとでは、スイッチはオフです。スイッチは送り先のアカウントを名指しするもので、バックアップはアカウントではありません。リンクは未確認で未承諾のまま戻るので、復元後の最初の同期では何も送られず、どのイベントも変わりません。何を送るかを選ぶには、スイッチをもう一度オンにします。

## 失われるもの

| エントリー | intervals.icu では |
|---|---|
| 心拍数の目標を1分あたりの拍数で持つステップ | しきい値心拍数が保存されていればそのパーセント、なければ目標なしでステップが送られます |
| intervals.icu が読まない単位の目標 | ステップはそれなしで送られます |
| 押されるのを待つステップ | 言葉 |
| 筋トレのワークアウト | セットが言葉になります。Veloq ではセットのままです |
| レースの目標タイム | 説明の1行 |
| 時間のステップの横に打ち込んだ時間、または時間のステップの横の距離 | 送られません。intervals.icu がステップから計算します |
| ステップのように読めるメモの行 | 行頭記号を付けて送られるので、言葉のままです |

Veloq では何も失われません。エントリーはすべてのフィールドを保ち、日のシートが、向こうに渡らなかったものを名指しします。

## スイッチがオフでも送られる唯一のもの

受け取ったワークアウトから始めた記録は、アップロードにそのワークアウトの番号を添えて送るので、intervals.icu が両者をペアにできます。書き込みはこれだけで、新しい権限は要らず、0.4.1 でも同じでした。

スマホから出ていくものについては、[プライバシーポリシー](/privacy/)にも同じことが書かれています。エントリーそのものについては、[Plan 画面](../../fitness/the-plan-screen/)をご覧ください。
