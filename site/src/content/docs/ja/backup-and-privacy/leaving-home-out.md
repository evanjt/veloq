---
title: 自宅を除く
description: アクティビティのスタートとゴール、つまり自宅の場所を、共有するトラックから除く方法です。
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

玄関から始まるアクティビティは、玄関を見せてしまいます。トラックを共有したりファイルを投稿したりすると、そこがあなたの家だと分かってしまいます。

## 設定する

**{{label backup.sectionExport}}** の中で、**{{label settings.exportPrivacyRowTitle}}** を開きます。

{{walk backup-export}}

Veloq はアクティビティの多くがどこから始まるかを調べます。目立つ場所が1つあれば候補に出すので、**{{label settings.exportPrivacyConfirm}}** でそこを自宅にできます。地図をタップして、自宅の場所を自分で決めることもできます。そのあと半径を選びます。頼りにする前に、その半径で何件のアクティビティが短くなるかを Veloq が教えてくれます。

{{walk backup-export-home}}

**{{label settings.exportPrivacyTitle}}** をオンにすると、GPX と FIT ファイルから、自宅の周りの円の内側にあるトラックの部分が、アクティビティのどこにあってもすべて除かれます。この円の中心は玄関ではありません。半径の3分の1から2分の1だけずらし、同じだけ広げてあるので、選んだ半径は必ず円の内側に収まり、時間をかけて共有したファイルから自宅の場所を絞り込まれることもありません。ずらし方は端末に保管された秘密の値で決まり、自宅を動かすと変わります。地図にはこの円が表示され、短くなるアクティビティの件数もこの円で数えます。自宅のそばを途中で通るアクティビティも含みます。短くなるのは書き出したコピーだけです。ライブラリは何も変わらず、セクションやタイムは完全なトラックで計測されます。

## 自宅なしでスタートとゴールを除く

初めてアクティビティを共有するとき、Veloq はスタートとゴールを除くかどうかを尋ねます。除くことを選ぶと、各ファイルからトラックの最初と最後の250 mが除かれ、自宅は設定されません。そのあと **{{label settings.exportPrivacyRowTitle}}** には、スタートとゴールを除いていると表示され、**{{label settings.exportPrivacyTitle}}** はオンになります。オフにすれば、自宅がなくてもファイルをそのまま共有できます。あとで自宅を設定すると、そちらを中心に除くようになります。まだ選んでいない場合は、選ぶまで各アクティビティファイルからスタートとゴールが除かれ、シートにもそう表示されます。 <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## 対象になるもの

- GPX と FIT ファイル。1件を共有する場合も、まとめて書き出す場合も同じです。
- Connect のページから作る同じファイル。除外が設定されているかどうかは、ページの書き出しのページに表示されます。

## 対象にならないもの

- 暗号化した書き出しと、復号した書き出しは、丸ごとのコピーです。自宅の場所も完全なトラックも残ります。共有のためではなく、ライブラリを移したり保管したりするためのものだからです。
- バックアップ。自宅の座標はバックアップに一切入りません。入るのは自宅を選んだという印だけで、復元のあとに Veloq からもう一度設定するよう求められます。

## アクティビティが短すぎて共有できないとき

除外するとトラックがほとんど残らない場合、Veloq はファイルを書かずに、書き出せるものが残っていないと知らせます。
