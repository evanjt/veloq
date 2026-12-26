---
title: 录制
description: Veloq 如何在手机上录制活动，出了问题会怎么办，以及它会把什么发送到应用之外。
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq 直接在手机上录制活动：户外是 GPS 轨迹，室内靠传感器，力量训练则是逐组记录。这一切都不需要我们这边的账号，录制的内容只会发到你指定的地方。

## 从这里开始

- [你的第一次活动](your-first-activity/)：开始、运动、结束、保存。
- [传感器](sensors/)：配对心率带、功率计或踏频传感器。
- [计划训练和路线](planned-workouts/)：从日历开始，并跟随已保存的路线。
- [力量训练](strength-workouts/)：组数、休息、杠铃杆和杠铃片。
- [Garmin 手表](garmin-watch/)：手表上的 Veloq 界面、它存着的计划，以及跟随一次训练。
- [小组件和快捷方式](widgets-and-shortcuts/)：主屏幕小组件和一键进入的方式。
- [通知](notifications/)：Veloq 会发什么通知，以及它需要什么才能发。

## 详细说明

想了解背后的运作方式，可以看这里。

- [GPS 和自动暂停](advanced/gps-and-auto-pause/)
- [继续一次录制](advanced/resuming-a-recording/)
- [休息和杠铃片](advanced/rest-and-plates/)
- [通知及其发送的内容](advanced/notification-payloads/)
- [限制](advanced/limits/)
