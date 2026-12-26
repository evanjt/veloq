---
title: セクションやルートが変わるとき
description: 線が動く、分かれる、まとまる、消える理由、それに数回のアクティビティがかかる理由、そして何が変わったかの読み方。
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

セクションは、一度引いたら終わりではありません。新しいアクティビティはどれも新たな証拠で、ときどきその証拠が、線が少しずれて引かれていたと告げます。Veloq は線を引き直し、その理由を書き留めます。

## セクションが変わるわけ

- **線が動く。** 新しいアクティビティが古い線の少し横を通るので、線がそれらに沿って引き直されます。セクションは同じセクションのまま、少し違う地面の上にあります。
- **セクションが分かれる。** 長めに切り直すのが引き直しで済むのは、セクションのアクティビティを保っているあいだだけです。それらの {{fact sections.splitShedPercent}} パーセントを超えるものを外してしまうなら、それは別の地面なので、独立したセクションとして分かれます。
- **2つのセクションがまとまる。** 2本の線が、実は同じ1つの地面だったとわかります。一方が引き継ぎ、もう一方はそこへ引退します。ずっと短いセクションが、ずっと長いセクションの地面を引き継ぐことはありません。
- **セクションが消える。** その地面が見つからなくなるので、セクションは解消されます。

セクションは自分で変えることもでき、それも履歴に残ります。そちらは[セクションを直す](../fixing-a-section/)にあります。

## 数回のアクティビティがかかるわけ

おかしなアクティビティが1回あっただけで、セクションが引き直されるべきではありません。横に最大 {{fact sections.sidewaysWaitMetres}} メートルずれ、両端の動きが {{fact sections.endWaitMetres}} メートル未満の線は、すぐに引き直されます。それより大きなものは、{{fact sections.changeConfirmations}} 回続けてアクティビティがそれを求めるまで待ちます。見つからなくなったセクションが解消されるのも、同じ回数が続いたあとだけです。

そのため、変化が表に出るのは、最初の兆しから数回のアクティビティのあとです。ライブラリを一度に同期しても、アクティビティを1つずつ同期したときと同じ線に落ち着きます。

## 変化が出る場所

アクティビティを開き、**{{label activityDetail.tabs.sections}}** タブをタップします。そのアクティビティのまわりで線が変わったセクションは、その行の下の1行でそう伝えます。アクティビティに行のないセクションは、一覧の下の **{{label sectionHistory.changesTitle}}** カードに、その変化を並べます。

変化をタップすると、セクションの **{{label sectionHistory.title}}** が開きます。来たもとの項目に印が付き、ページはそこまでスクロールします。同じページには、セクションのメニューからも行けます。

{{walk activity-section-change}}

アクティビティは変化のまわりにあっただけで、変化を起こしたわけではありません。そのため、行はセクションに何が起きたかを伝え、誰がしたかは伝えません。

## 前後を読む、線を固定する

各項目は、何が変わったかと、わかるときはその理由を伝えます。たとえば、両端があなたのアクティビティの多くが折り返す場所に移った、あるいは、通るアクティビティが少ない区間が外された、などです。その下に、変化のあとに来たアクティビティが並びます。

切り直しの項目には **{{label sectionHistory.beforeAndAfter}}** ボタンがあります。古い線と新しい線だけを地図に描くので、どこで分かれるかが見えます。線が1本の項目には、代わりに **{{label sectionHistory.showOnMap}}** があります。

切り直しで記録が動くことがあります。以前のベストタイムが違う範囲で出されていた場合、記録はセクションの今の始点と終点で計算し直され、項目がそう伝えます。何も動かさなかったごく小さな引き直しが続いたものは、[セクションの読み方](../reading-a-section/)で説明しているとおり、目立たない1行にまとめられます。

**固定が持つもの。** 履歴は、保存された線の版を残しています。**{{label sectionHistory.revert}}** はその1つを戻し、先に確認します。するとセクションはその線に固定され、**{{label sectionHistory.unpin}}** をタップするまで、検出はそのままにします。固定の解除も履歴に記録され、その時点から検出がまた線を引きます。

{{walk section-history}}

## 消えたセクションの行き先

まとまったセクションや解消されたセクションは、削除されません。そのページは履歴で開き、どうなったかを伝えます。まとまったセクションは、引き継いだセクションを指し示し、保存された線のあるセクションは元に戻せます。セクションが消えてから {{fact sections.returnArrivals}} 回の到着のうちに地面がまた形を成せば、名前も履歴もそのままに、同じセクションとして戻ってきます。

アプリの更新で置き換えられたセクションも残されています。ルートとセクションの設定の **{{label sectionHistory.seeRetired}}** に並び、1つを元に戻すと、そのときのままに戻ります。

{{walk settings-routes-and-sections}}

## ルート

ルートはアクティビティ全体のまとまりなので、その変化は、誰が入っているかについてです。履歴は、アクティビティが加わったときや外れたとき、ルートがほかのルートを取り込んだときやほかのルートにまとまったとき、ルートから別のルートが分かれたとき、基準のアクティビティが動いたとき、解消されたときを伝えます。加わったアクティビティには、どれだけ近く一致したかが出ます。そのルールは[ルートの照合のしかた](../advanced/how-routes-are-matched/)にあります。

まとまって消えたルートも履歴を残し、そのページは取り込んだルートを指し示します。ルートの履歴は、セクションと同じように、そのページから開きます。
