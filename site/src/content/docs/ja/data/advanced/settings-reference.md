---
title: 設定画面を行ごとに
description: 設定タブで各設定がどこにあるか、時々しか出ない行、表示、マップ、ストレージの選択肢の意味。
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---
作られたままの設定タブを、グループごとに説明します。「sometimes」と書かれた行は、必要なものが揃うまで隠れています。

## タブを上から下へ

いちばん上に、アカウントを開く **{{label settings.account}}** の行があります。スマホにネットワークがないときは、その上にオフラインの行が出て、記録に権限が必要なときは、記録の権限についてのカードが出ます。リンクしたデバイスのアイコンは、タブの右上にあります。

| グループ | 行 |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}、{{label settings.maps}}、{{label settings.summaryCard}}、そして並べ替えられる各画面を一覧する 1 つの行 **{{label layout.editScreens}}** |
| {{label settings.groupCollects}} | {{label settings.activityHistory}}（sometimes）、{{label thresholds.title}}、{{label planReminder.pageTitle}}、{{label recording.settings}}、{{label sensors.title}}、{{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}、{{label backup.title}}、{{label remoteLink.title}}、{{label importCollection.title}}、{{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}、{{label support.forum}}、提供されているときは {{label support.tipTitle}} と intervals.icu に登録するリンク |
| {{label settings.groupAbout}} | {{label settings.appTour}}、{{label settings.releaseNotes}}、{{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}、{{label support.viewCrashLog}}、そしてデバッグモードを解除しているときは {{label settings.debugMode}} のスイッチ、オンにすると開発者ダッシュボード |

グループの下には、バージョンの行があります。それを {{fact debug.unlockTaps}} 回、毎回直前のタップから {{fact debug.unlockSeconds}} 秒以内にタップすると、**{{label settings.debugMode}}** のスイッチが解除されます。デバッグモードをオンにすると、アクティビティ、セクション、ルートのページに、開発者ダッシュボードと診断が加わります。

**Backup & restore** の行は、バックアップがリカバリーキーのために一時停止しているあいだは日付の代わりに注意書きを表示し、自動バックアップがオンのあいだだけ、最後のバックアップの日付を表示します。

## {{label settings.display}}

**{{label settings.appearance}}** は、システム、ライト、ダークから選びます。**{{label settings.units}}** は、自動、メートル法、ヤード・ポンド法で、自動のときは、intervals.icu に接続していればその設定を、そうでなければスマホの地域設定を使います。**{{label settings.formDisplay}}** は、自動、絶対値、パーセントです。**{{label settings.primarySport}}** は、サイクリング、ランニング、スイミングです。**{{label settings.language}}** は、アプリが翻訳されている言語を一覧し、地域の違いを含めて {{fact app.locales.length}} ロケールです。

## {{label settings.maps}}

**{{label settings.terrain3D}}** は、オフ、スマート、常にから選びます。スマートでは、ルートの最も低い点と高い点が {{fact maps.smartReliefMetres}} m 以上離れているときに、フィードのカードとアクティビティのマップを 3D で描きます。**{{label settings.defaultStyle}}** はベースマップを選び、**{{label settings.smartFallback}}** は、スマートな衛星スタイルが、画像の質が低い場所で何に切り替わるかを決めます。**{{label settings.customiseByActivity}}** は、アクティビティの種類ごとにマップスタイルを設定します。ヒートマップと、そこから隠すアクティビティの一覧もここにあり、ヒートマップをオフにするとそのタイルは削除されます。

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** は {{fact maps.tileBudgetChoicesMb}} MB のいずれかで、初期値は {{fact maps.tileBudgetDefaultMb}} です。ここでの 1 メガバイトは 100 万バイトです。**{{label settings.clearMapCaches}}** は、消せるマップのキャッシュができてから表示され、マップのタイル、ヒートマップのタイル、3D のプレビューを削除します。これらは、マップを使うと戻ってきます。**{{label settings.clearAllReload}}** は、キャッシュしたアクティビティ、トラック、ルートの照合を消して、ダウンロードし直すもので、デモでは使えません。アクティビティとストリームが、古さを理由に削除されることはありません。

## {{label planReminder.pageTitle}}

このページには計画のリマインダー、**{{label planReminder.switch}}** があり、オンにするまではオフです。毎朝その日のセッションとレースを知らせ、何もない日には何も言いません。スマホが持っておけるのは 14 日分なので、14 日間 Veloq を開かないと止まります。intervals.icu のアカウントがあれば、**{{label planExchange.group}}** グループもあり、そこに **{{label planExchange.switch}}** があって、オンにするまではオフです。その下の 1 行には、最後にいつ送ったかと、待っているエントリーの数が出ます。腕時計の行は、intervals.icu がワークアウトを送る腕時計を示します。スイッチが何を送るか、求める 2 つの権限、オフにすると何が起きるかは、[計画のやりとり](../../../sources/exchanging-plans/)にあります。

## {{label settings.activityHistory}}

intervals.icu のソースが接続されているあいだだけ表示されます。期間は {{fact sync.activityDays}} 日から始まります。スライダーはさらに遡る方向にしか動かず、その件数のおおよその数と、取得にかかる時間の下限を示します。intervals.icu が、問い合わせられる速さを制限しているためです。
