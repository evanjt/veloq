---
title: アクティビティを探す
description: 名前での検索、日付・距離・時間・獲得標高・種目・ラベルでの絞り込み、そして何も見つからないときの対処。
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

フィードの上部にある検索欄をタップすると、フィルターが開き、名前も入力できます。どちらもスクロールして見えている分だけでなく、スマホにあるライブラリ全体が対象です。

{{walk tab-feed}}

## 検索

検索欄は、アクティビティの名前か種目に一致します。大文字小文字、アクセント記号、余分な空白は関係ないので、大文字で入力しても小文字の名前が見つかります。種目も対象で、オープンウォーターの種目名で検索すればスイムが出てきます。検索欄にフォーカスするとフィルターが開きます。名前を確定するとフィルターが閉じ、名前はチップとして残ります。検索を閉じると、名前が消えてフィルターも閉じます。

## フィルター

パネルは開いている間、リストの上に固定されます。

{{walk feed-filter-panel}}

- **種目チップ**: ライド、ラン、水泳、徒歩、筋トレなど。
- **4つのボタン**: 日付、距離、時間、獲得標高。スマホでは2つずつ2段に並びます。押すとその下にバーが現れ、ほかのバーは隠れます。もう一度押すと隠れます。設定済みのフィルターのボタンは強調表示されます。各バーにはハンドルが2つあり、両方を端に置いたままなら何も絞り込みません。日付のバーには、過去90日、今年、昨年のプリセットがあります。
- **獲得標高**: 1本のバーで「合計」と「キロあたり」(ヤード・ポンド法では1マイルあたり)を切り替えられます。合計は上った距離の総メートル数です。キロあたりは、獲得標高を距離(キロメートル)で割った値です。1キロメートルに満たないアクティビティや、距離または獲得標高がないものは値を持たないので、設定中は除外されます。両方を設定すると組み合わせて働きます。ライブラリのどのアクティビティにも獲得標高がないときは、このボタンは表示されません。また、獲得標高の範囲を設定している間は、intervals.icu アカウントの検索は使えません。
- **ラベルチップ**: よく使うものが先頭です。ラベルの出どころは[アクティビティを編集する](../editing-an-activity/)を見てください。

種類の違うフィルターは重ね合わせで働きます。たとえば「ランで、10キロメートルを超え、昨年」のようにです。同じ種類のチップは「または」です。種目を2つ選ぶと、どちらかに当てはまるものが表示されます。

パネルを閉じているときは、有効なフィルターがそれぞれ外せるチップとして表示され、一致した件数も出ます。

## 見つからないとき

フィードはどのフィルターを使っていたかを伝え、**{{label common.clearFilters}}** を出します。

## スマホにないとき

リストの最後まで来ていて、名前を入力したか日付範囲を設定している場合、**{{label feed.remote.offer}}** が表示されます。これは intervals.icu に問い合わせて、見つかったものを専用の見出しの下に並べ、タップするとダウンロードして開きます。intervals.icu アカウントの接続が必要です。名前検索で返ってくる件数には intervals.icu 側の上限があり、上限に達するとアプリが知らせます。

地図には専用のフィルターがあります。[地図](../the-map/)で説明しています。
