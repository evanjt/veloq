---
title: マップスタイルと衛星画像の対応範囲
description: ライト、ダーク、衛星、スマートがそれぞれ何を描くか、そして画像が国によって鮮明だったり、そうでなかったりする理由。
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---
{{label navigation.settings}} の {{label settings.maps}} にある **{{label settings.defaultStyle}}** で、マップが何を描くかを選びます。ライトマップ、ダークマップ、衛星画像、または **{{label settings.smartSatellite}}** です。**{{label settings.customiseByActivity}}** を使うと、1 つのアクティビティの種類に、ほかとは違うスタイルや 3D 設定を使えます。

{{walk settings-maps}}

## 各スタイルが描くもの

ライトとダークはベクターマップで、道路、水、ラベルを、タイルからスマホ上で描きます。{{label settings.satellite}} は航空写真です。**{{label settings.smartSatellite}}** はその両方で、鮮明なところは画像、そうでないところはベクターマップです。

## 画像が鮮明な場所がある理由

世界全体の鮮明な写真を持っている提供元は、1 つもありません。Veloq は複数の提供元に問い合わせます。

- **地域の提供元**は、国や州の航空測量で、スイスの swisstopo、フランスの IGN、アメリカの NAIP、ドイツのいくつかの州やほかの国の測量などです。それぞれが、自分の範囲とズームに含まれる地面にだけ答え、アプリは、2 つが重なるときにどちらが上に描かれるかが分かる順に並べています。
- **グローバルレイヤー**は、Sentinel-2 の雲なし画像です。どこでも答えますが、タイルのズーム 14 を超えると細部を失うので、近づくとぼやけます。

タイルは、その地面を持っている地域の提供元に問い合わせます。提供元の範囲は、四角ではない国の上にかぶせた四角形なので、国境の近くでは、「ここに画像はありません」を表す写真で答えることがあります。Veloq はそうした写真を知っていて、タイルがないものとして扱い、次の提供元に問い合わせます。

## スマートの動作

{{diagram map-picks-satellite}}

スマートは「鮮明なときだけ画像」です。スマホがオンラインで、マップが表示している地面を地域の提供元がカバーしているときに、画像を描きます。それ以外ではフォールバックのマップを描き、どれにするかは **{{label settings.smartFallback}}** の設定で決まります。**{{label settings.smartFallbackTheme}}** はアプリのライトまたはダークのテーマに従い、{{label settings.light}} か {{label settings.dark}} に固定することもできます。この設定は、どこかでスマートを選んでいるときだけ表示されます。

鮮明かどうかは、マップが表示している地面について問い合わせます。アクティビティのマップは、そのルートについて問い合わせます。すべてを表示するマップは、最初に開いた地面について 1 度だけ問い合わせて答えを保持するので、パンしているあいだにスタイルが指の下で変わることはありません。

## オフラインの衛星

画像はスマホに保存されません。オフラインでは描くものがないので、衛星に設定したマップは、代わりにテーマのベクターマップを描きます。あなたの選択はそのままで、接続が戻れば画像も戻ります。ベクターマップは保存されているので、代役になるのはそれです。[オフラインマップ](../offline-maps/)を見てください。

## クレジット

どの提供元も、クレジットの表記を求めています。マップは、描いている提供元の短いクレジットを表示し、ライセンスの画面には、それぞれの完全なクレジットとライセンスがあります。
