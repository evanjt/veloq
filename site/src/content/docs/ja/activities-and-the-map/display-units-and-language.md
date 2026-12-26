---
title: 表示、単位、言語
description: ライトとダーク、メートル法とヤード・ポンド法、フォームの表示方法、メインのスポーツ、Veloq が使える言語。
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** は、設定の「外観」の下にある最初の行です。

{{walk settings-display}}

## テーマ

**システム**、**ライト**、**ダーク**から選びます。システムはスマートフォンの設定に合わせます。

## 単位

**{{label settings.units}}**: 自動、メートル法、ヤード・ポンド法から選びます。自動では、intervals.icu に単位の設定があればそれに合わせます。なければスマートフォンの設定に合わせ、スマートフォンが何も示さないときは地域で決まります。アメリカ、リベリア、ミャンマーはヤード・ポンド法です。

## フォーム

**{{label settings.formDisplay}}** は、フォームの書き方を選びます。自動、絶対値、パーセントの3つです。フォームは intervals.icu から来る値なので、接続されたソースがフィットネスを提供しているときだけこの行が表示されます。該当するソースがないライブラリには表示されません。

## メインのスポーツ

**{{label settings.primarySport}}**: サイクリング、ランニング、スイミングから選びます。Veloq があなたの競技として扱うスポーツです。

## 言語

**{{label settings.language}}** には、デンマーク語、ドイツ語(ドイツとスイス)、英語(オーストラリア、イギリス、アメリカ)、スペイン語(スペインとラテンアメリカ)、フランス語、イタリア語、日本語、オランダ語、ポーランド語、ポルトガル語(ポルトガルとブラジル)、簡体字中国語が並び、さらにスマートフォンに合わせる **System** があります。地域ごとの版を別々に数えると全部で17です。オーストラリア英語とスイスドイツ語は、あえて地元の言い回しで書いています。

## 自分に合った見え方

文字の大きさは、スマートフォンで設定したサイズに従います。数字のグリッド、グラフのラベル、タブバーは1.3倍で大きくなるのが止まるので、読みやすさと配置が保たれます。それを超えるとグリッドは1列減り、2倍からは1列になります。ボタンの大きさは、iPhone では 44 ポイント以上、Android では 48 以上です。視差効果の軽減の設定も、地図を含めて守られます。 <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

グラフの各点は画面読み上げで読み上げられ、**Show data** を押すとどのグラフも表で見られます。地図上のクラスターの点は、件数も読み上げられます。

タブレットや開いた状態の折りたたみスマートフォンでは、地図のページでシートが地図の横に並びます。iOS ではそのウィンドウが端末の向きに合わせて回転します。スマートフォンは縦向きのままですが、全画面にしたグラフだけは例外です。
