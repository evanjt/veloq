---
title: アクティビティの中身
description: シートの後ろの地図、シート上のタブ、統計カード、そして各数値の出どころ。
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

フィードのカードをタップすると、アクティビティが開きます。

{{walk tab-feed}}

## 地図とシート

トラックは地図の上にあり、その上にシートがかぶさっています。シートは3つの高さで止まります。**{{label maps.sheetStop.peek}}**、半分、全体です。数字を読みながら、自分がどこにいたかも見えます。高さの間はドラッグで動かします。トラックのないアクティビティ(ジムのセッションやトレーナーでのライド)は、1枚のシンプルなページになります。

{{walk activity-sheet}}

タブレットや十分に広いウィンドウでは、シートは地図の上ではなく、地図の横に並びます。

ヘッダーの 3 つの点には、アクティビティの操作がまとまっています。グラフ、統計カード、ゾーンに並べるブロックができたら、**{{label layout.editTitle}}** でそれらのエディターが開きます。[画面を自分好みにする](../making-the-screens-yours/)をご覧ください。

## 地図のボタン

**{{label maps.layers}}** には、地図に描くものがまとまっています。

- 地図のスタイル。ライト、ダーク、衛星写真。
- 3D 地形。
- **{{label maps.colorByGradient}}**。アクティビティに標高があるときに使えます。トラックを段階で色分けします。平坦から2パーセントまで、次に2から5、5から10、10を超えるもので、下りは寒色、上りは暖色です。 <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- このアクティビティの周りの**ヒートマップ**、**区間**、**ルート**。3つとも最初はオフで、Veloq は、アクティビティ、区間、ルートの地図ごとに別々に選択を覚えます。

{{walk activity-layers}}

その横には、地図を全画面にするボタンと、地図を回したり傾けたりすると現れるコンパスがあります。地図上の区間や一致したルートをタップすると、そのタブが開き、シートは最も低い高さから持ち上がります。

アクティビティを離れるときのスタイル、3D、カメラは、そのアクティビティ用に保存されます。カメラを動かしたあとで3Dを離れると、フィードの画像がそこから描き直され、元に戻すこともできます。

## タブ

- **{{label activityDetail.tabs.charts}}** は常にあります。[グラフの読み方](../reading-the-charts/)をご覧ください。
- **Exercises** は、筋トレのセッションでは最初のタブです。
- **Lengths** はプールでのスイム用です。泳法ごとの表と、すべてのレングスが見られます。
- **{{label activityDetail.tabs.route}}** は、このアクティビティを同じルートの他のアクティビティと比べます。まだ一致するものがなければ、そう表示します。その下の **{{label routeHistory.changesTitle}}** には、このアクティビティが名前に挙がっているルートの変更が 1 件ずつ並びます。ルートへの参加や、元になったルートの移動などで、参加したときは一致も添えられます。その後に統合されて消えたルートの変更も残ります。1 件をタップすると、そのルートの履歴で開きます。
- **{{label activityDetail.tabs.sections}}** には、アクティビティが通ったすべての区間のカードがあり、それぞれにあなたのタイムの小さなプロットが付きます。いちばん上の行は、記録の数(速い、遅い)を数え、変わった区間の数、変わったものがなかったこと、あるいはまだ確認中であることを伝えます。カードを1回タップすると地図に印が付き、もう1回タップすると開きます。カードをスワイプして外すと、このアクティビティから取り除かれます(元に戻せます)。区間の線が引き直された場合や、記録がこのアクティビティの前後で移った場合は、そのカードのプロットの下に1行で書かれます。その行をタップすると、その区間の履歴が該当の位置で開きます。カードの下の **{{label sectionHistory.changesTitle}}** には、上にカードがない変更が残ります。たとえば、その後なくなった区間で、理由と記録が添えられます。変更の前後にアクティビティがどこにあったかは書きますが、それが原因だと言うことはありません。

ルートと区間のタブは、GPS のあるアクティビティで、ルートの照合がオンのときだけ現れます。[ルートと区間](../../routes-and-sections/)をご覧ください。

## 通知が届いた理由

通知を生んだアクティビティでは、グラフのタブの統計カードの下に **{{label activity.notificationClaim.title}}** が表示されます。そこには、送られたときの通知と、判断の根拠になった数字が入っています。区間での自分のタイムと、超えるべきタイム、あるいはしきい値のステップのワット数などです。通知が送られた時点でルートの照合がまだ確定していなかった場合は、そのことも書かれます。通知を生まなかったアクティビティには何も表示されません。

## たどった計画

計画に沿って Veloq が記録したアクティビティでは、グラフのタブに **{{label activityDetail.planSteps.title}}** が表示され、計画の順にステップごとに 1 行ずつ並びます。**{{label activityDetail.planSteps.planned}}** は、ステップの時間または距離と、計画に書かれたとおりの目標です。**{{label activityDetail.planSteps.done}}** は、そのステップが続いた時間と、目標の単位（ワット、心拍数、ペース）でのストリームの単純平均です。記録がたどり着かなかったステップは **{{label activityDetail.planSteps.notReached}}** と読めます。採点も、チェックも、色付けもありません。

ステップのどこからかを知っているのは、ステップに沿った記録だけです。ステップ付きの計画エントリーがある他のアクティビティには、そのエントリーの計画されたステップだけの **{{label activityDetail.planSteps.title}}** がもう 1 つ出て、それぞれの時間または距離が並び、ラップは別のリストのままです。数が偶然そろっても、ステップとラップを結ぶ行はありません。

## 統計カード

グラフの下には、トレーニング負荷、パワー、心拍数、ケイデンス、スピードまたはペース、新しい土地、エネルギー、コンディションのカードが並びます。アクティビティにその数字があるときだけカードが現れ、そのストリームがすでにグラフのレーンになっているカードは外されます。カードをタップすると、その奥のシートが開きます。最大値、その横に並ぶ数字、心拍数ではその日の安静時心拍数と変動です。

クリティカルスピードを動かしたランニングやスイムでは、ペースのカードの最大値の代わりに、そのステップが表示されます。**{{label statsScreen.criticalSpeed}}**、到達したペース、ペースが動いた秒数です。サイクリングのアクティビティの eFTP のステップも、同じようにパワーのカードに出ます。表示されるペースが変わらないステップは出しません。下がった場合は、そのまま表示します。

いくつかのカードは、出どころを書いています。

- **Needs intervals.icu** は、intervals.icu から取得していないアクティビティで、心拍回復、ストレイン、天気が表示される場所に出ます。
- **新しい土地**は、触れた地図のマスのうち、それ以前のアクティビティが一度も通っていなかったものの割合です。[新しい土地](../../maps-and-charts/advanced/new-ground/)をご覧ください。
- **{{label activity.stats.conditions}}** は、intervals.icu がそのアクティビティについて持つ天気から気温を出し、カードに intervals.icu と書かれます。詳細には、気温と体感温度の幅、風の幅、最大の突風、風が吹いてきた方角が、{{label activity.stats.temperatureRange}}、{{label activity.stats.feelsLikeRange}}、{{label activity.stats.windRange}}、{{label activity.stats.strongestGust}}、{{label activity.stats.windFrom}} として出ます。intervals.icu が持つ天気の系列から読み、系列があるときだけ行が出ます。センサーの値はあなたの端末のもので、カードには **{{label activity.stats.deviceSensor}}** と書かれます。

## どこにあるか

最初のタブ(グラフ、または筋トレの種目)の最後に、1つの行があります。**{{label activity.places.title}}** です。そこには **{{label activity.places.thisPhone}}** と、そのアクティビティを持っているすべてのサービスが並びます。確認する価値のあることが1つだけあるときは、たとえば **{{label activity.places.status.notUploaded}}** のように、それが出ます。

{{walk activity-places-row}}

タップすると、全体の経緯が見られます。

{{walk activity-places-sheet}}

リストには場所ごとに1行あり、各場所は Veloq が実際に見たことだけを主張します。

- **{{label activity.places.onThisPhone}}** は、あなたのライブラリです。元のファイルが保存されているときと、Veloq 自身がアクティビティを記録したときに、そう書かれます。
- **intervals.icu** は、リスト全体が最後にそのアクティビティを挙げた日に確認済み、アップロードを読み戻した日にアップロード済み、リストからなくなったと Veloq が気づいた日からなくなった、と表示されます。別のアカウントにあるコピーは、今のことについては何も言いません。
- **Garmin** は、Veloq が読み取った日に読み取り済みと表示されます。intervals.icu が Garmin から受け取ったアクティビティには、Garmin から来たと書かれますが、それは今日 Garmin にあるという意味ではありません。
- **{{label activity.places.watch.name}}** は、ケーブルでつないだ Garmin ウォッチです。Veloq が読み取った日、またはつないでいるあいだは今の状態で読み取り済みと表示されます。[ケーブルでつなぐ Garmin ウォッチ](../../sources/garmin-watch-cable/)を見てください。
- **Health Connect**、**Apple Health**、**{{label activity.places.files}}** には、読み取った日が書かれます。

各場所の下には、その場所が提供したものが出ます。地図、グラフ、ラップ、セットなどです。何も提供しなかった場所には、何も書かれません。心拍数は、その記録元があるときだけ名前が挙がります。

場所の下の **{{label activity.places.changes.title}}** には、Veloq が気づいた変化が新しい順に並び、それぞれに日付と理由が付きます。動いた数字は、古い値と新しい値が出て、intervals.icu が新しい値を送ったのか、Veloq が測り直したのか、結合したファイルがより完全な記録をくれたのかも書かれます。アクティビティが離れたソースには、アクティビティが残った理由が書かれます。1 つの数字の同じ日の複数の変化は 1 行にまとまります。何も記録がなければ、グループには **{{label activity.places.changes.none}}** と出ますが、それは今までに何も変わらなかったという意味ではありません。

このリストからは、intervals.icu でアクティビティを開く、Veloq が記録したものをアップロードまたは再試行する、Garmin を接続する、筋トレのペアリングを解除する、といった操作ができます。Veloq がファイルを保存しているアクティビティなら、取り込んだものも含めて intervals.icu にアップロードでき、intervals.icu から消えたあとはもう一度アップロードできます。タップするまで、何もアップロードされません。

アクティビティの一部が読み込めなかったときは、トラックかストリームのどちらかを示す通知が出ます。

## 開けないアクティビティ

削除されたアクティビティを開くと、名前、スポーツ、日付、距離と、なくなった日が書かれたページが出ます。わかる場合は理由も書かれます。intervals.icu からなくなった、元のヘルスストアで削除された、Veloq であなたが削除した、などです。ダウンロードするものがもう残っていないので、再試行はありません。

アクティビティの保存された詳細が壊れていて、再構築に使えるコピーも残っていないときは、そのことと、Veloq が気づいた日がページに書かれます。Veloq はまずコピーを試すので、これが表示されるのは、コピーを使い切ったあとだけです。
