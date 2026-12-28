---
title: 关联电脑
description: 扫一个码，浏览器就能读取你的资料库。两端各点什么，会问你什么，以及如何撤销。
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect 把你的资料库放到电脑的浏览器里，而资料库本身仍留在手机上。关联是必须先做的一步。只要一分钟，也不用注册账号。

## 在电脑上

在最新版的 Chrome、Edge 或 Firefox 里打开 **veloq.fit/connect**。页面会显示一个二维码和三个步骤。

{{walk connect-link}}

## 在手机上

在设置里打开 **{{label settings.groupKeeps}}**，再打开 **{{label remoteLink.title}}**。

{{walk settings-linked-devices}}

点 **{{label remoteLink.link}}**。相机会以 **{{label remoteLink.scanTitle}}** 的形式打开。对准电脑上的码。手机接受一个码的时间是 {{fact link.pairingSeconds}} 秒，而且只能用一次。页面在等待期间会自动换一个新码，用过的或已经过期的码会被拒绝。

## 会问你什么

在分享任何内容之前，手机会先问浏览器可以做什么。读取资料库始终是允许的。其他权限都是开关，只会显示浏览器申请的那些，而页面会把它们全部申请。编辑和导入默认开启，删除默认关闭：

- **{{label remoteLink.allowEdit}}** 允许它重命名，以及修改设置和路段。
- **{{label remoteLink.allowImport}}** 允许它导入活动文件。
- **{{label remoteLink.allowDelete}}** 允许它删除路段、力量训练和标签。没有任何权限可以删除活动。

点 **{{label remoteLink.confirm}}** 完成关联，或点 **{{label remoteLink.decline}}** 取消。浏览器会以厂商和系统命名，比如 Windows 上的 Chrome。之后你可以给它改名。

关联完成后，手机可能会问 Veloq 能否发送通知。这是已关联的浏览器在 Veloq 没有打开时向手机询问有什么变化的方式。

电脑关联一天后，手机会发出一条通知，写明是哪台电脑以及关联的日期。点它会打开那台电脑的页面，{{label remoteLink.remove}} 就在那里。移除这台电脑会取消这条通知。

## 它能看到什么

已关联的浏览器可以读取你资料库里它的权限允许的任何内容，读取发生时手机会显示是谁在读。Veloq 服务器上没有任何副本。默认情况下，页面会在浏览器里保存一份副本，这样手机不在身边时页面也能打开，账户菜单里有个开关可以不保存任何副本。这份副本用同一浏览器存储里的密钥加密，所以它的私密程度和那台电脑的账户与磁盘相当：能用那个浏览器的人都能读到它。在共用电脑上，请只关联一次会话，或者关掉副本。关联上传输的详细内容见[关联发送的内容](../advanced/what-the-link-sends/)。

## 能维持多久

关联在 {{fact link.idleDays}} 天没有连接后失效，每次连接都会续期。每周都用的电脑会一直保持关联。搁置一整个季节的，就需要重新扫码。

## 解除关联

任何一端都可以结束关联。

- 在电脑上，打开账户菜单，选 **{{label connectPage.unlink}}**。手机在线时，会弹出一个框问你要不要也从手机上移除；否则，手机会在关联失效时丢掉这个浏览器，或者你自己去手机上移除。无论哪种，页面都会清除它的密钥和副本。
- 在手机上，打开 **{{label remoteLink.title}}**，选中设备，再点 **{{label remoteLink.remove}}**。页面会在下次连上手机时，或关联失效时，清除它的副本。

这两种方式都不会删除手机上的任何东西。

被移除的电脑会移到列表底部的 **{{label remoteLink.removedTitle}}**，连同它做过的修改。除非你点 **{{label remoteLink.removedClear}}**，它的名字最多保留 {{fact link.removedKeepDays}} 天。它做过的删除、导入和导出也同样保留 {{fact link.removedKeepDays}} 天。

## 如果关联不上

请看[关联建立不起来时](../when-the-link-does-not-form/)。
