---
title: Demoen
description: Et eksempelbibliotek til at se dig omkring i, før du logger ind nogen steder, og hvordan du forlader det.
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

Er du ikke klar til at give et login eller en bunke filer fra dig? **{{label login.tryDemo}}** åbner et bibliotek med eksempelaktiviteter, hvor kort, grafer, fitnesstal og en planlagt kalender er udfyldt, så skærmene har noget at vise.

Aktiviteterne er eksempeldata, der følger med i appen, ikke fra nogen konto. De er dateret i forhold til i dag, så feedet ser friskt ud, hver gang du åbner det.

## Hvad demoen er, og hvad den ikke er

Det er en måde at se appen på. Den bruger ingen konto og taler ikke med nogen udbyder. Den uploader aldrig noget og sender ingen notifikationer. Intet fra den bliver gemt: når du lukker appen, er den slut.

Det er ikke en sandkasse til dine egne data. Hvis du allerede har et bibliotek med rigtige aktiviteter på telefonen, spørger Veloq først, før demoen starter, for den erstatter det bibliotek. Siger du nej, ændrer der sig ingenting.

Mens den kører, markerer et banner **{{label demo.banner}}** den, med en knap **{{label settings.leaveDemo}}** til når du er klar.

## At forlade den

Åbn **{{label settings.account}}**, den øverste række på fanen Indstillinger. Det sidste kort på den side er **{{label settings.leaveDemo}}**. Det spørger én gang og fører dig så tilbage til loginskærmen.

{{walk settings-account-leave-demo}}

Derfra virker [enhver vej ind](../ways-in/). Hvis du logger ind oven på demoen, ryddes eksempelaktiviteterne stille og roligt væk.
