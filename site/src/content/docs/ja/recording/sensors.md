---
title: センサー
description: 心拍ストラップ、パワーメーター、ケイデンスセンサーのペアリングと、2つが同じものを送ってきたときの Veloq の動き。
sidebar:
  order: 3
translatedFrom: f0424948bdaef00960911befd0d60ee145959844
claims:
  - says: Veloq reads heart rate, cycling power, cycling speed and cadence, and running speed and cadence sensors over Bluetooth LE.
    proof: src/features/sensors/lib/gatt.ts
  - says: The wheel speed and distance of a cycling speed and cadence sensor are not recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: A sensor that is connected and sends nothing is flagged, and one fresh reconnect is tried while the sensor is still sending its signal.
    proof: src/features/sensors/lib/connectionHealth.ts
  - says: When two sensors send the same kind of reading, one is recorded, and the athlete picks which.
    proof: src/features/sensors/lib/sensorSource.ts
  - says: A reading older than a few seconds is no longer used as the current value.
    proof: src/features/recording/lib/sensorSamples.ts
  - says: The demo has simulated heart rate, power and cadence sensors.
    proof: src/features/sensors/lib/simulatedSensors.ts
---
センサーは、スマホには測れないものを記録に足してくれます。心拍、パワー、ケイデンスです。Veloq は Bluetooth でセンサーと通信するので、センサー側に入れるものはありません。

## ペアリングする

**{{label navigation.settings}}** を開き、**{{label settings.groupCollects}}** の下にある **{{label sensors.title}}** を開きます。

{{walk settings-sensors}}

先にセンサーを起こしてください。ストラップを着けるか、クランクを回します。そのあと **{{label sensors.scan}}** をタップし、自分のセンサーの横の **{{label sensors.pair}}** をタップします。ペアリング済みのセンサーは、記録を始めるときに自動で再接続されます。心拍、パワー、ケイデンスのタイルは、それを送るセンサーがペアリングされてはじめて、初期設定で表示されます。ペアリングしたあとの、次の記録開始から戻ります。記録画面のセンサーチップをタップすることもできます。

## 読み取れるもの

| センサー | Veloq が記録するもの |
|---|---|
| 心拍 | 心拍。拍ごとの間隔は記録しません。 |
| サイクリングパワー | パワーとケイデンス。 |
| サイクリングのスピードとケイデンス | ケイデンス。ホイールの速度と距離は記録しません。 |
| ランニングのスピードとケイデンス | ランニングのケイデンスと、屋内ランのときの速度。 |

スマートトレーナーの操作と、ANT+ には対応していません。センサーのバッテリー残量は、接続したときに一度だけ表示されます。

## 2つのセンサー、ひとつの値

2つのセンサーが同じものを送ってくる場合、たとえばストラップと時計がどちらも心拍を送ってくる場合、Veloq はどちらか一方だけを記録します。切り替えるには、「Record heart rate from」と書かれた行と、もう一方のセンサーの名前をタップします。

## 接続できないとき

- **Bluetooth がオフ。** Veloq がそう伝え、Android ではオンにするよう案内します。
- **権限。** Android 12 以降では、近くのデバイスの権限を求められます。Android 11 以前では、位置情報の権限が必要で、位置情報もオンにします。それらのバージョンでは、その方法で Bluetooth デバイスを探すためです。iPhone では、初回に Bluetooth の許可を求められます。
- **接続されているのにデータがない。** 少し待っても値が来ないと、ステータスが **{{label sensors.status.noData}}** になります。センサーがまだ信号を出していれば、Veloq は一度だけ再接続します。センサーによっては、ブロードキャストをオンにする必要があり、その旨がメッセージに出ます。

{{fact recording.sensorStaleSeconds}} 秒より古い値は、現在の値としては使われません。なので、ストラップが途切れても、最後の1拍がそのまま表示され続けることはありません。

デモでは、センサーはシミュレーションです。機器がなくても、タイルが埋まっていくのを見られます。
