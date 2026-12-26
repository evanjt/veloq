---
title: アプリロック
description: アプリロックで防げること、防げないこと、オンにする方法。
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

アプリロックをオンにすると、Veloq を開くときに顔認証、指紋認証、またはスマホのパスコードを求められます。初期状態ではオフで、Veloq からオンにするよう促すことはありません。

## オンにする

**{{label settings.title}}** を開き、**{{label settings.groupKeeps}}** の中の **{{label appLock.settings.title}}** を選んで、**{{label appLock.settings.switch}}** をオンにします。

{{walk settings-app-lock}}

最初に、スマホが本人かどうかを確認します。オフにするときや、バックグラウンドにいられる時間を長くするときも、もう一度確認されます。認証を拒否すると、何も変わりません。画面ロックのないスマホでは使えないので、先にパスコード、PIN、パターンのいずれかを設定してください。

Veloq がバックグラウンドにいてから再び認証を求めるまでの時間は、戻るたびに毎回、または1分後、5分後、15分後から選べます。初期値は1分です。アプリを終了したときは、必ず認証を求めます。

## 防げること

ロック解除済みのスマホを手にした人が、Veloq の中身をのぞくことはできません。画面は隠れ、アプリ切り替え画面に出る Veloq の画像も隠れます。

## 防げないこと

- **ファイル**: 隠すのは画面だけです。スマホ上のライブラリは暗号化しません。
- **記録**: レコーダーは覆われません。ロックを解除しなくても、アクティビティの一時停止、停止、保存ができます。センサーとストレージの設定は、解除するまで待ちます。
- **ウィジェットと通知**: あなたが選んだ内容がそのまま表示されます。
- **リンクしたパソコンとブラウザ**: 読み取りはできます。Veloq のロックを解除するまで、何も変更できません。
- **Android 12 以前のスクリーンショット**: ロックがオンの間、Veloq のスクリーンショットは撮れません。新しい Android では影響しません。

## スマホのロックとライブラリ

Veloq はライブラリのファイルを暗号化しません。スマホを拾った人からライブラリを守っているのは、スマホの画面ロックです。**{{label settings.storage}}** のストレージバーの下にある注記が、どちらの状態かを教えてくれます。

画面ロックがないと、スマホを持っている人なら誰でも Veloq を開いてライブラリを読めます。何も聞かれずに復元キーを表示することもできます。それを防ぐには、パスコード、PIN、パターンのいずれかを設定してください。

このロックでは、次のものは防げません。

- **root 化されたスマホ**、または Veloq と同じ権限を持つソフトウェア。
- **Veloq として動くソフトウェア**: Veloq が読めるものは読めます。
- **特殊な機器**: 最後の再起動以降にロック解除されたスマホに使われた場合。

## iPhone 自身のロック

最近の iPhone では、ホーム画面から任意のアプリに Face ID を必須にすることもできます。そのロックはこのロックとは別物です。アプリの内容を通知のプレビューから隠す働きもあり、Apple の[アプリをロックまたは非表示にする](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios)ガイドで説明されています。Veloq のロックは通知には手を加えません。
