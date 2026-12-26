---
title: 記録
description: Veloqがスマートフォンでアクティビティを記録するしくみ、問題が起きたときの動き、アプリの外に送るもの。
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloqはスマートフォン自体でアクティビティを記録します。屋外ならGPSのトラック、屋内ならセンサー、筋トレならセットごとのログです。私たちのアカウントは要りませんし、記録は、あなたが送った先にだけ行きます。

## ここから始める

- [最初のアクティビティ](your-first-activity/): 開始、移動、停止、保存。
- [センサー](sensors/): ストラップ、パワーメーター、ケイデンスセンサーのペアリング。
- [予定ワークアウトとルート](planned-workouts/): カレンダーからの開始と、保存したルートをたどること。
- [筋トレ](strength-workouts/): セット、休憩、バーとプレート。
- [Garmin ウォッチ](garmin-watch/): ウォッチ上の Veloq の画面、ウォッチが持つプラン、ワークアウトをたどること。
- [ウィジェットとショートカット](widgets-and-shortcuts/): ホーム画面のウィジェットと、ワンタップで入る方法。
- [通知](notifications/): Veloqが出す通知と、そのために必要なもの。

## 詳細

しくみを知りたいときのために。

- [GPSとオートポーズ](advanced/gps-and-auto-pause/)
- [記録を再開する](advanced/resuming-a-recording/)
- [休憩とプレート](advanced/rest-and-plates/)
- [通知とその内容](advanced/notification-payloads/)
- [上限](advanced/limits/)
