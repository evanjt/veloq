---
title: 传感器
description: 配对心率带、功率计或踏频传感器，以及两个传感器发送相同数据时 Veloq 怎么处理。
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

传感器能给录制补上手机测不到的东西：你的心率、功率和踏频。Veloq 通过蓝牙和它们通信，所以传感器上什么都不用装。

## 配对一个传感器

打开 **{{label navigation.settings}}**，然后在 **{{label settings.groupCollects}}** 下点 **{{label sensors.title}}**。

{{walk settings-sensors}}

先把传感器唤醒：戴上心率带，或者转一下曲柄。然后点 **{{label sensors.scan}}**，再点你那个传感器旁边的 **{{label sensors.pair}}**。配对过的传感器会在你开始录制时自动重新连接。心率、功率或踏频的数据块默认只有在配对了能提供该数据的传感器后才会显示，配对后下次开始时会回来。你也可以点录制界面上的传感器标签。

## 它能读取什么

| 传感器 | Veloq 录制的内容 |
|---|---|
| 心率 | 心率。不包括逐次心跳间隔。 |
| 骑行功率 | 功率和踏频。 |
| 骑行速度和踏频 | 踏频。不包括轮速和距离。 |
| 跑步速度和步频 | 跑步步频，室内跑步时还有速度。 |

Veloq 不控制智能骑行台，也不支持 ANT+。传感器的电量只在它连接时显示一次。

## 两个传感器，一个读数

如果两个传感器发送相同的数据，比如心率带和手表都在发心率，Veloq 只录制其中一个。点写着“录制心率来源”的那一行，再点另一个传感器的名字就能切换。

## 连不上的时候

- **蓝牙没开。** Veloq 会告诉你，在 Android 上还会提示你打开。
- **权限。** Android 12 及更新版本会请求附近设备权限。Android 11 及更早版本需要位置权限，并且要打开位置信息，因为这些版本就是靠它来发现蓝牙设备的。iPhone 第一次会请求蓝牙权限。
- **已连接，没有数据。** 等了一会儿仍没有读数后，状态会显示 **{{label sensors.status.noData}}**。如果传感器仍在发送信号，Veloq 会重新连接一次。有些传感器需要打开广播功能，提示信息会说明是哪些。

超过 {{fact recording.sensorStaleSeconds}} 秒的读数不再作为当前值使用，所以掉线的心率带不会一直显示它最后一次心跳。

在演示模式里，传感器是模拟的，所以不需要任何硬件，你也能看到数据块被填满。
