---
title: Linking a computer
description: Scan one code and a browser can read your library. What to tap on each end, what you are asked, and how to undo it.
sidebar:
  order: 2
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

Connect puts your library in a browser on a computer, while the library itself stays on your phone. Linking is the one step that has to happen first. It takes a minute, and there is no account to make.

## On the computer

Open **veloq.fit/connect** in a current Chrome, Edge or Firefox. The page shows a QR code and three steps.

{{walk connect-link}}

## On the phone

Open **{{label settings.groupKeeps}}** in Settings, then **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Tap **{{label remoteLink.link}}**. The camera opens as **{{label remoteLink.scanTitle}}**. Point it at the code on the computer. The phone accepts a code for {{fact link.pairingSeconds}} seconds and once. The page draws a new one while it waits, and a code that has been used or has gone stale is refused.

## What you are asked

Before anything is shared the phone asks what the browser may do. Reading your library is always given. The others are switches, shown for the rights the browser asked for, and the page asks for all of them. Editing and importing start on, and deleting starts off:

- **{{label remoteLink.allowEdit}}** lets it rename and change settings and sections.
- **{{label remoteLink.allowImport}}** lets it bring in activity files.
- **{{label remoteLink.allowDelete}}** lets it remove sections, strength workouts and labels. No right deletes an activity.

Tap **{{label remoteLink.confirm}}** to link, or **{{label remoteLink.decline}}** to stop. The browser is named by its make and system, such as Chrome on Windows. You can rename it afterwards.

After the link is made the phone may ask whether Veloq can send notifications. That is how a linked browser asks the phone for what changed when Veloq is not open.

A day after a computer is linked, the phone posts one notification that names it and the day it was linked. Tapping it opens that computer's page, where {{label remoteLink.remove}} is. Removing the computer cancels the notification.

## What it can see

A linked browser can read anything in your library that its rights allow, and the phone shows who is reading while it happens. There is no copy on a Veloq server. By default the page keeps a copy in the browser so it still opens when the phone is away, and the account menu has a switch to keep none. The copy is encrypted under a key kept in the same browser storage, so it is as private as that computer's account and disk: anyone who can use that browser can read it. On a shared computer, link for one sitting or turn the copy off. The detail of what crosses the link is in [what the link sends](../advanced/what-the-link-sends/).

## How long it lasts

A link lapses after {{fact link.idleDays}} days without a connection, and each connection renews it. A computer you use every week stays linked. One you leave for a season asks for a fresh scan.

## Taking a link away

Either end can end it.

- On the computer, open the account menu and choose **{{label connectPage.unlink}}**. While the phone is connected a box offers to remove it from the phone too; otherwise the phone drops the browser when its link lapses, or you remove it there. The page erases its keys and its copy either way.
- On the phone, open **{{label remoteLink.title}}**, pick the device and **{{label remoteLink.remove}}**. The page erases its copy the next time it reaches the phone, or when the link lapses.

Nothing on your phone is deleted by either.

A removed computer moves to **{{label remoteLink.removedTitle}}** at the foot of the list, with what it changed. Its name stays for up to {{fact link.removedKeepDays}} days unless you tap **{{label remoteLink.removedClear}}**. Deletes, imports and exports it made stay for {{fact link.removedKeepDays}} days too.

## If it will not link

See [when the link does not form](../when-the-link-does-not-form/).
