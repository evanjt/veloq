---
title: 演示模式
description: 在登录任何账号之前先逛一逛的示例资料库，以及如何退出。
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

还不想交出登录信息，也没有一堆文件？点 **{{label login.tryDemo}}**，就会打开一个示例活动资料库，地图、图表、体能数据和计划日历都已填好，各个页面都有东西可看。

里面的活动是应用自带的示例数据，不来自任何账号。它们的日期是相对今天计算的，所以不管你什么时候打开，动态看起来都是最近的。

## 演示模式是什么，不是什么

它只是用来看看应用的样子。它不使用账号，也不与任何数据提供方联网。它不会上传任何东西，也不会发送通知。演示里的一切都不会保留：关闭应用，演示就结束了。

它不是用来试你自己数据的沙盒。如果手机上已经有包含真实活动的资料库，开始演示前会先询问，因为演示会替换掉那个资料库。选“不”，一切保持原样。

演示运行期间，会有一条 **{{label demo.banner}}** 横幅作标记，旁边的 **{{label settings.leaveDemo}}** 按钮供你准备好时使用。

## 退出

打开 **{{label settings.account}}**，它是“设置”标签页的第一行。该页最后一张卡片是 **{{label settings.leaveDemo}}**。它只会确认一次，然后带你回到登录界面。

{{walk settings-account-leave-demo}}

之后，[任何一种进入方式](../ways-in/)都可以用。在演示之上登录，会悄悄清除示例活动。
