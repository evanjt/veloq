---
title: Notifikationer
description: De beskeder, Veloq kan sende, hvordan du slår dem til, og hvilke der ikke har brug for noget fra en server.
sidebar:
  order: 7
translatedFrom: 9a6b15eca663fc088a02ec6a4f9194a01e5c5f56
claims:
  - says: The plan reminder is one notification a day for the next 14 days, none for an empty day.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: Finish on the Android notification of a strength workout stops it and opens its review, as Finish on the workout screen does.
    proof: src/features/recording/lib/endStrengthSession.ts
  - says: Activity notifications need a library with a source that announces a new activity, and a personal API key, files only and the demo have none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: The switch is off until the athlete turns it on, and the first time shows a privacy notice.
    proof: src/i18n/locales/en-GB.json#privacyHint
  - says: Recording, interrupted-recording and rest-over notifications need only the phone's own permission.
    proof: src/features/recording/lib/liveActivity/restAlert.ts
  - says: Personal bests, faster than usual, slower than usual, fitness milestones and strength sessions have their own switches.
    proof: src/i18n/locales/en-GB.json#strengthSession
  - says: Faster and slower than usual compare the activity with the three efforts before it in its direction, none older than a number of days.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
---

Veloq sender nogle få slags notifikationer. De fleste kan du lade være slået fra, og flere har slet ikke brug for noget fra os.

## Sådan slår du aktivitetsnotifikationer til

Åbn **{{label navigation.settings}}**, og derefter **{{label notifications.settings.title}}** under **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Vælg **{{label notifications.settings.enable}}**. Med en kilde, der sender push, kommer privatlivsbeskeden først, og telefonen spørger om sin egen tilladelse bagefter. Seks kontakter mere, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** og **{{label notifications.settings.strengthSession}}**, vælger, hvilke fund der er en besked værd. En slags, der er slået fra, falder tilbage til den almindelige aktivitetsbesked.

Hurtigere og langsommere end normalt sammenligner aktiviteten med de tre indsatser før den på den samme rute eller strækning i samme retning. En indsats, der er mere end {{fact routes.trendReachDays}} dage ældre end aktiviteten, tæller ikke med. Efter en lang pause er der derfor under tre indsatser at sammenligne med, og så sendes ingen sådan besked.

Notifikationer kræver et intervals.icu-login via OAuth eller en Garmin-forbindelse. En personlig API-nøgle, et bibliotek med kun filer og demoen har ingen, og skærmen siger, hvilket der gælder for dig.

## Dem, der ikke har brug for en kontakt

Disse kræver kun telefonens egen tilladelse, og ingen server er involveret:

- **Optagelse i gang.** Android-notifikationen eller iPhones Live Activity, mens du optager. Tryk på den for at komme tilbage til optagelsen. På Android har en aktivitet Pause, Omgang og Afslut, og en styrketræning har Afslut, som stopper den og åbner gennemgangen.
- **Optagelse afbrudt.** Hvis Android lukker Veloq under en aktivitet, tilbyder en notifikation at genoptage den.
- **Hvilen er slut.** I en styrketræning, når en hvile slutter, med det næste sæt.
- **Planlagt i dag.** Den daglige planpåmindelse, slået fra, indtil du slår den til under **{{label planReminder.switch}}** på siden **{{label planReminder.pageTitle}}**. Den nævner de pas og løb, der er planlagt for dagen, og siger intet på en tom dag. Telefonen rummer de næste 14 dage af dem, så hvis du ikke åbner Veloq i 14 dage, stopper de, til du gør det. Den kommer under **{{label planReminder.channelName}}**. Mere under [at planlægge din træning](../../fitness/planning/).

## Hvad der sendes for at lave en

Til en aktivitetsnotifikation gemmes telefonens push-token, dit atlet-id og en nøgle, telefonen har lavet, på vores server i en begrænset tid. Push-beskeden bærer begivenhedstypen og id'erne forseglet under den nøgle, aldrig selve sætningen. De firmaer, der leverer den, kan se, at der er sendt en, men ikke hvem den er til eller hvilken aktivitet. Sætningen bygges på telefonen ud fra dit eget bibliotek. [Notifikationer og hvad de sender](../advanced/notification-payloads/) er den fulde beskrivelse.
