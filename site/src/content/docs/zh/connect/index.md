---
title: Connect
description: 浏览器或终端在你的电脑上读取和编辑手机里的资料库，以及背后的细节。
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect 让电脑查看并修改你的资料库，而资料库始终留在你的手机里。没有账号，Veloq 服务器上也没有副本：网页、`veloq` 命令和 Python 包都是通过两台设备之间的一条加密通道直接向你的手机查询。

网页在 veloq.fit/connect，用手机扫一个码就能关联。

## 从这里开始

- [关联电脑](linking-a-computer/)：扫码，选择电脑可以做什么，以及如何解除关联。
- [Connect 导览](a-tour-of-connect/)：各个页面，宽屏多出来的功能，以及只留在手机上的部分。
- [在电脑上导入和导出](import-and-export-on-a-computer/)：拖入一个活动文件夹，或把资料库整个取出。
- [关联建立不起来时](when-the-link-does-not-form/)：每条提示是什么意思。

## 细节

分析页面算的是什么，检测实验室如何试验设置，关联上传输的内容，如何运行你自己的中继，以及快捷键。


- [分析页面](advanced/the-analysis-pages/)
- [检测实验室](advanced/the-detection-lab/)
- [关联发送的内容](advanced/what-the-link-sends/)
- [运行你自己的中继](advanced/running-your-own-relay/)
- [键盘快捷键](advanced/keyboard-shortcuts/)
