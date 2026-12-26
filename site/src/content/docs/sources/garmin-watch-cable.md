---
title: A Garmin watch on a cable
description: Reading activities straight off a Garmin watch plugged into an Android phone, what each message means, and what it cannot do.
sidebar:
  order: 4
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

A Garmin watch can hand its activity files to the phone over its charging cable. Veloq reads them, keeps the ones your library lacks, and does it without the watch syncing to anything first. It is handy for the run that never reached Garmin Connect, and for a trip with no signal.

## What you need

- an Android phone, and the cable that came with the watch, with an adapter if the phone has a different port
- a Garmin watch set to its **phone** or **MTP** USB mode, not mass storage
- the feature on: open **{{label experimental.title}}** in the **{{label about.developer}}** group of Settings and turn on **{{label experimental.usbWatch.title}}**

With no account at all, the first screen has a row, **{{label login.startWatch}}**, that brings the watch's activities by cable. {{label login.watchBrings}}

It is a preview, so it is off until you turn it on. With it off and a Garmin watch plugged in, the notification panel offers it once, and a tap turns it on and opens the watch screen. That offer reads the phone's own list of attached devices and nothing else.

## Reading the watch

Plug the watch in. A watch mark appears in the title bar while it is on the cable, and it opens the watch screen, titled **{{label watchImport.title}}**.

{{walk watch-import}}

The first time, save the activity on the watch and let it sync first, then tap **{{label watchImport.action.connect}}**. Android asks to let Veloq use the device. Veloq then reads the watch's list of files, sets aside the ones the library already holds, and shows the rest under **{{label watchImport.listTitle}}**. Pick some or take them all, and Veloq copies them across and imports them like any other file.

A watch can take up to {{fact watch.gettingReadySeconds}} seconds to get ready, so give it a minute before you start fiddling.

A read carries on if you leave the screen or close Veloq. Files already copied are kept, so a cable pulled halfway costs you the file in hand and nothing more. **{{label watchImport.action.cancel}}** stops after the current file.

## What each message means

| The screen says | What it means | What to do |
|---|---|---|
| {{label watchImport.line.absent}} | Nothing on the cable the phone recognises. | Check the cable carries data, not only charge. |
| {{label watchImport.line.preparing}} | The watch is opening up to the phone. | Wait. |
| {{label watchImport.line.preparingSlow}} | It has not answered in time. | Do as it says: reseat the cable and check the watch's USB mode. |
| {{label watchImport.line.needsTap}} | Android has not yet let Veloq in. | Tap {{label watchImport.action.connect}} and accept. |
| {{label watchImport.line.busy}} | The watch is using its own storage, such as saving an activity. | Wait, then try again. |
| {{label watchImport.line.ready}} | Everything is in place. | Tap {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | The files you asked for are across. | Unplug, or read again. |
| {{label watchImport.line.stalled}} | The watch went quiet mid-read. | Reseat the cable and try once more. |
| {{label watchImport.line.unsupported}} | Veloq could not talk to this watch. | Set its USB mode to phone or MTP. |
| {{label watchImport.line.off}} | Two faults in a row, so the feature switched itself off. | Tap {{label watchImport.action.turnOn}} when you are ready to try again. |

## Safety

Veloq only reads from your watch. It writes nothing to it and deletes nothing from it.

Any USB connection to a watch can still restart it or end a recording in progress, whatever is on the other end. Save the activity and sync the watch before you plug it in.

## What it cannot do

- It does not work on iPhone.
- It does not reach a watch that appears to the phone as a drive. Set the watch to its phone or MTP mode instead.
- It reads activities. Sleep and heart rate variability may already have left the watch, so those come from your Garmin key or another source, not from the cable.

An activity the watch holds shows in its **{{label activity.places.title}}** list as **{{label activity.places.watch.name}}**, in [inside an activity](../../activities-and-the-map/inside-an-activity/). The other Garmin routes are in [Garmin](../garmin/).
