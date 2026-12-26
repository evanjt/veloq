---
title: 検出ラボ
description: どれかを保存する前に、1 つの走行エリアで、セクションとルートのグループ化の設定をコンピューターで試す方法。
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---
ラボでは、検出の設定が何をもたらすかを、実際に変える前に確認できます。設定を本当に変えると、スマホはライブラリ全体を分析し直します。ラボは同じ検出を 1 つの走行エリアで実行し、結果を今のものの隣に描きます。

{{walk connect-detection-lab}}

## 表示されるもの

**{{label connectPage.detectionLab.mode}}** で試す対象を選びます。セクションの設定か、**{{label connectPage.detectionLab.modeGrouping}}** です。**{{label connectPage.detectionLab.area}}** には、よく走る場所が名前と訪問回数つきで並び、ほかを選ぶまでは先頭が選ばれています。**{{label connectPage.detectionLab.values}}** は、エンジンを動かした範囲にわたるスライダーで、今スマホが持っている値から始まります。

セクションモードでは、マップに今スマホが持っているセクションと、新しい値で何が変わるかを描きます。凡例には、色から読み取れる 3 つが挙がります。**{{label connectPage.detectionLab.legendRidden}}**、**{{label connectPage.detectionLab.legendMerged}}**、**{{label connectPage.detectionLab.legendDropped}}** です。**{{label connectPage.detectionLab.changes}}** は、各セクションとその変化を一覧し、変化がなければ **{{label connectPage.detectionLab.noChanges}}** と伝えます。

グループ化モードでは、ページがルートを数えます。**{{label connectPage.detectionLab.groupingNowThen}}**。

## 試行のしくみ

スライダーを放すと、スマホで実行が始まり、ページに進行状況が出ます。スマホにはセクションの実行用のスロットが 1 つしかなく、スマホ自身のプレビュー画面も同じスロットを使います。そのため、実行中にスライダーを放すとその実行を取り消して別の実行を始め、前の実行に対して届いた答えは捨てられるので、マップに 2 つが混ざって描かれることはありません。

スマホが自分のプレビューを実行中なら、ラボは **{{label connectPage.detectionLab.busy}}** と伝えます。ほかの作業が終わるまで検出を保留しているなら **{{label connectPage.detectionLab.held}}** と伝え、終わらなかったプレビューについては、再び実行できる時刻を示します。

ラボ自身は何も比較しません。エンジンが前のリストと後のリストを作り、どのセクションがどれと対応するかを示すので、ラボとスマホ自身のプレビューは一致します。

エンジンが拒否する値を入力しても試行はされず、ラボはスマホが持っている値のままにします。

## 保存するか、離れるか

**{{label settings.previewKeep}}** は、確認のあとで値をスマホに適用します。確認には、その代償が示されます。**{{label settings.previewKeepWarning}}** グループ化については **{{label settings.groupingKeepWarning}}** と出ます。**{{label settings.previewDiscard}}** は値を捨てます。値を試したままページを離れようとすると先に確認があり、値は保存されません。

値の意味と、それぞれがセクションに何をするかは、[チューニング](../../../routes-and-sections/advanced/tuning/)にあります。同じ試行は、スマホの設定のセクションのプレビューでも実行できます。
