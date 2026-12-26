---
title: 権限
description: Veloq がスマホに求めるすべての権限、求めるタイミング、それぞれがなくても何ができるか。
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---
Veloq は、起動時ではなく、機能が必要になった瞬間に権限を求めます。断った権限があっても動作し、表が止まるものを示している部分だけが例外です。

Veloq は、iPhone では {{fact os.iosMin}} 以降、Android では {{fact os.androidMin}} 以降で動きます。

| 権限 | iPhone | Android | 求めるタイミング |
|---|---|---|---|
| 位置情報 | アプリの使用中。「常に」は、Siri、コントロールセンター、ウィジェットから始めるために 1 度だけ求める | アプリの使用中 | 記録を始めるとき、またはマップで現在地を求めるとき |
| Bluetooth | あり | スキャンと接続 | センサーをペアリングするとき |
| カメラ | あり | あり | Nextcloud のアプリパスワード、またはリンクするコンピューターのコードをスキャンするとき |
| 通知 | あり | あり | 通知をオンにするとき |
| ヘルスケア | Apple ヘルスケア、読み取りのみ | Health Connect、読み取りのみ | ソースとして追加するとき |
| ローカルネットワーク | あり | 求めない | ネットワーク上のコンピューターが、リンクのためにスマホを見つけるとき |
| Face ID、指紋、PIN | Face ID か Touch ID、なければパスコード | 指紋か PIN | リカバリーキーを表示するとき、または App ロックがオンで Veloq を開くとき。ロックのないスマホでは何も求めない |

最近の iPhone では、ホーム画面からのアプリの起動に Face ID を必須にすることもできます。これはスマホ自身のロックで、Veloq の [App ロック](../../../backup-and-privacy/app-lock/)とは別のものです。

## intervals.icu

これは、スマホではなく、intervals.icu のアカウントに対する権限です。OAuth でサインインすると、アクティビティ、ウェルネス、カレンダー、設定の読み取りだけを求め、ほかには何も求めません。

| 権限 | 求めるタイミング | 用途 |
|---|---|---|
| アクティビティの書き込み | 最初の記録、または下のスイッチ | 記録のアップロード、ペアリングの送信 |
| カレンダーの書き込み | **{{label planExchange.switch}}** をオンにするとき | あなた自身の計画エントリーと変更の送信 |

2 つは、スイッチ自身のタップで、1 つのページでまとめて求めます。カレンダーの書き込みを断ると、スイッチはオフのままです。アクティビティの書き込みを断ると、エントリーは送られ、ペアリングは Veloq の中に残ります。個人用 API キーはすでに両方を持っているので、ページは出ません。[計画のやりとり](../../../sources/exchanging-plans/)をご覧ください。

## 位置情報

記録ではトラックを描くために、マップでは現在地を示すために使います。iPhone では **常に** は任意で、クイックスタートの画面から始めたアクティビティが動いているときに 1 度だけ求めます。断っても、アプリ内で始めたアクティビティは、「使用中」の許可のまま記録されます。

Android では、Veloq はバックグラウンドの位置情報を使いません。記録はフォアグラウンドサービスで、アクティビティが続くあいだ通知を表示し、フォアグラウンドの許可だけで動きます。

## Bluetooth

Veloq は、心拍、パワー、ケイデンスのセンサーに接続します。Android 12 以降では、スキャンに位置情報の許可は要りません。Android 11 以前では、Veloq は古い Bluetooth の権限を使います。これはそれらのバージョン向けにだけ宣言していて、Android 自身のルールが適用されます。Bluetooth のハードウェアがないスマホでも Veloq は動き、センサー画面がその旨を伝えます。

## カメラ

2 種類のコードのためです。WebDAV バックアップを設定するときの Nextcloud アプリパスワードの QR コードと、コンピューターをリンクするときのコンピューターのコードです。音は録音しません。

## ヘルスケア

iPhone では、Veloq は Apple ヘルスケアからワークアウトを、ルート、心拍、パワー、ケイデンス、スピード、距離とあわせて読み取り、ウェルネスがオンなら、安静時心拍数、心拍変動、睡眠、体重、歩数も読み取ります。Android では、Health Connect が、Veloq が宣言している読み取り権限を通じて、同じものを提供します。運動とそのルート、心拍、パワー、スピード、距離、獲得標高、安静時心拍数、心拍変動、睡眠、体重、そしてそれ以前の履歴です。Veloq はどちらからも読み取りだけを求め、書き込みは宣言しません。

## Android に持たせないよう Veloq が求めるもの

Veloq は、音声の録音、他のアプリの上への描画、共有ストレージの読み書きの権限をブロックします。選んだファイルを Veloq が読めるのは、スマホ自身のファイルピッカーのおかげです。

## ローカルネットワークとリカバリーキー

同じネットワークにあるコンピューターは、ローカルネットワーク経由でスマホを見つけ、iOS が先に確認します。リカバリーキーは、ロックが設定されていれば、スマホ自身のロックで本人確認ができてから表示されます。
