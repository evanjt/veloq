---
title: 把家的位置去掉
description: 怎么让你活动的起点和终点，也就是你住的地方，不出现在分享的轨迹里。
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

从你家门口出发的活动，会显示你的家门口。如果你分享轨迹或发布文件，那里就是你住的地方。

## 设置

在 **{{label backup.sectionExport}}** 下，打开 **{{label settings.exportPrivacyRowTitle}}**。

{{walk backup-export}}

Veloq 会看你的大多数活动从哪里出发。如果有一个地方特别突出，它会提出来，点 **{{label settings.exportPrivacyConfirm}}** 就把它当作家。或者在地图上点一下，把家放在正确的位置。然后选一个半径。在你依赖它之前，Veloq 会告诉你这会缩短你多少次活动。

{{walk backup-export-home}}

打开 **{{label settings.exportPrivacyTitle}}** 后，GPX 和 FIT 文件会去掉轨迹中落在家周围一个圆内的每一段，不管它出现在活动的什么位置。这个圆并不以你的家门为中心：它从家门偏移了半径的三分之一到一半，并且同样放宽了这么多，所以你选的半径总是在圆内，而且长期分享的文件也无法钉死你家的位置。这个偏移由保存在设备上的一个秘密值决定，你搬动家的位置时它会改变。地图上显示的就是这个圆，被缩短的活动数量也是按它来计算的，包括中途经过家的活动。只有导出的副本会被缩短。你资料库里的任何东西都不变，你的路段和用时仍是按完整轨迹测量的。

## 没有家也能去掉起点和终点

第一次分享活动时，Veloq 会问是否去掉起点和终点。如果你选择去掉，每个文件会去掉轨迹最前和最后的 250 m，并且不设置家。**{{label settings.exportPrivacyRowTitle}}** 之后会显示起点和终点已去掉，**{{label settings.exportPrivacyTitle}}** 也是打开的。把它关掉就能分享完整文件，也不需要设置家。以后设置了家，就会改为围绕家来裁剪。如果你还没有选择，每个活动文件在你选之前都会去掉起点和终点，面板里会这么说明。 <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## 它涵盖什么

- GPX 和 FIT 文件，不管你分享一次活动还是导出很多次。
- 从 Connect 页面生成的同样的文件，它的导出页会说明有没有设置裁剪。

## 它不涵盖什么

- 加密导出和未加密导出都是完整的副本。它们保留你家的位置和完整的轨迹，因为它们是用来搬家或保存你的资料库的，不是用来分享的。
- 备份。它根本不包含你家的坐标，只包含一条“你选过一个家”的记号，恢复之后 Veloq 会请你重新设置。

## 活动太短，没法分享时

如果裁剪之后轨迹所剩无几，Veloq 会告诉你没有可导出的内容，而不是写出一个文件。
