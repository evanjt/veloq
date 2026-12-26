---
title: 試験的な機能
description: スイッチの向こうにある 6 つの未完成の機能、それぞれが加えるもの、オンにすると何に同意することになるか。
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---
Veloq の 6 つの機能はプレビューです。初期状態ではオフで、オフのあいだは表示されず、それぞれ専用のスイッチでオンにします。ここが、それらを説明する唯一のページです。ほかのページでは触れず、ここにリンクします。

設定の最下部にある **{{label about.developer}}** グループの **{{label experimental.title}}** を開きます。行には、いくつオンになっているかが出ます。

ページは次の注意書きから始まります。{{label experimental.previewNote}} スイッチはその機能だけのもので、全体のスイッチはありません。

## スイッチの向こうにあるもの

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} オンにすると、睡眠や安静時心拍数のようなウェルネスの値を、そのセクションでのあなたのスピードと並べるカードがセクションのページに加わり、セクション一覧にはチップが付きます。チップには、ウェルネスを提供するソースが必要です。

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} **intervals.icu のアカウント**を変更する 4 つの操作がこのスイッチの向こうにあります。コピーを Garmin のファイルに差し替える、スタブのアクティビティを更新する、自動の差し替え、元ファイルのアップロードです。サインインとデータの取り込みを含む Garmin との接続そのものは、このスイッチの向こうではありません。デモのライブラリだけは、Garmin の画面をスイッチの向こうに置いています。デモには接続できる Garmin がないからです。スイッチをオンにすると、自動の差し替えがバックグラウンドジョブに **{{label backgroundJobs.jobTitle.garminSwap}}** として現れ、一時停止、再開、今すぐ実行ができます。

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} オンにするまではオフで、Garmin キーがなければ、チェックはそう伝えるだけで、Garmin には何も問い合わせません。

同じスイッチは、Veloq を閉じているあいだも、腕時計のセクションを新しく保ちます。火曜日のランでベストを出して Veloq を一度も開かなくても、ランが保存されると、スマホは Garmin の Veloq 画面に、追いかける新しいベストを送ります。届くのは、Veloq 画面からすでにセクションを受け取ったことのある腕時計だけです。通知は出ません。腕時計が届かないところにあれば、あとでもう一度試します。

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} 登りのあるスポーツ向けに、ベストエフォート画面に登りのセクションを加えます。

### {{label experimental.gradeAdjusted.title}}（{{label experimental.beta}}）

{{label experimental.gradeAdjusted.blurb}} ランニングのセクションやルートのグラフに、両方向を平地換算ペアで 1 つのプロットに重ねるビューが加わります。

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Garmin ウォッチをつなぐと、ウォッチ画面にライブラリにないアクティビティが一覧で出て、読み取れる状態になります。専用のページがあります。[ケーブルでつなぐ Garmin ウォッチ](../../../sources/garmin-watch-cable/)。

## オンにするとどうなるか

ページの注意書きには、これらはプレビューなので、オンにすればそのデータが今後の更新で消去されるかもしれないことを承知したものとする、とあります。各行には、機能が表示される場所へのリンク {{label experimental.open}} があります。セクション相関とグレード補正では、ライブラリにある例のセクションが開き、ライブラリにまだその機能が表示されるものがなければ、行がそう伝えます。そのほかの機能では、2 つの Garmin 機能がどちらも開く Garmin の画面と、ベストエフォート画面が開きます。 ウォッチの機能にはリンクがありません。その画面は、ウォッチがケーブルにつながっているときだけ表示されるためです。

## デバッグモード

デバッグモードは試験的な機能ではありません。開発者向けのダッシュボードと、アクティビティ、セクション、ルートのページの診断を加えるもので、設定のいちばん下にあるバージョンの行をタップすると解除されます。やり方は[設定リファレンス](../settings-reference/)にあります。
