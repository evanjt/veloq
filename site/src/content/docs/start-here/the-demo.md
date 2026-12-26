---
title: The demo
description: A sample library to look around before you sign in to anything, and how to leave it.
sidebar:
  order: 3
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

Not ready to hand over a login, or a pile of files? **{{label login.tryDemo}}** opens a library of sample activities, with the maps, charts, fitness figures and a planned calendar filled in, so the screens have something to show.

Its activities are sample data bundled in the app, not from any account. They are dated relative to today, so the feed looks recent whenever you open it.

## What the demo is, and is not

It is a way to see the app. It uses no account and talks to no provider. It never uploads anything and sends no notifications. Nothing from it is kept: closing the app ends it.

It is not a sandbox for your own data. If you already have a library with real activities on the phone, starting the demo asks first, since it replaces that library. Say no, and nothing changes.

While it runs, a **{{label demo.banner}}** banner marks it, with a **{{label settings.leaveDemo}}** button for when you are ready.

## Leaving

Open **{{label settings.account}}**, the top row of the Settings tab. The last card on that page is **{{label settings.leaveDemo}}**. It asks once, then takes you back to the sign-in screen.

{{walk settings-account-leave-demo}}

From there, [any way in](../ways-in/) works. Signing in over the demo clears the sample activities quietly.
