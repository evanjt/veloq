---
title: Meldingen
description: De berichten die Veloq kan sturen, hoe je ze aanzet en welke niets van een server nodig hebben.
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

Veloq plaatst een paar soorten meldingen. De meeste kun je uit laten, en een aantal heeft helemaal niets van ons nodig.

## Activiteitsmeldingen aanzetten

Open **{{label navigation.settings}}**, dan **{{label notifications.settings.title}}** onder **{{label settings.groupCollects}}**.

{{walk settings-notifications}}

Kies **{{label notifications.settings.enable}}**. Bij een bron die pusht komt eerst de privacymelding, en daarna vraagt de telefoon zijn eigen toestemming. Zes schakelaars meer, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}**, **{{label notifications.settings.newSection}}** en **{{label notifications.settings.strengthSession}}**, kiezen welke bevindingen een bericht waard zijn. Een soort die uit staat valt terug op het gewone activiteitsbericht.

Sneller en langzamer dan gebruikelijk vergelijken de activiteit met de drie inspanningen ervoor op dezelfde route of sectie, in dezelfde richting. Een inspanning die meer dan {{fact routes.trendReachDays}} dagen ouder is dan de activiteit telt niet mee, dus een activiteit na een lange pauze, met minder dan drie inspanningen om mee te vergelijken, stuurt zo'n bericht niet.

Meldingen hebben een intervals.icu-aanmelding met OAuth nodig, of een Garmin-verbinding. Een persoonlijke API-sleutel, een bibliotheek met alleen bestanden en de demo hebben ze niet, en het scherm zegt wat voor jou geldt.

## Degene die geen schakelaar nodig hebben

Deze hebben alleen de eigen toestemming van de telefoon nodig, en er is geen server bij betrokken:

- **Opname bezig.** De Android-melding, of de Live Activity op de iPhone, terwijl je opneemt. Druk erop om terug te komen bij de opname. Op Android heeft een activiteit Pauze, Ronde en Afronden, en een krachttraining heeft Afronden, dat hem stopt en de beoordeling opent.
- **Opname onderbroken.** Sluit Android Veloq tijdens een activiteit af, dan biedt een melding aan hem te hervatten.
- **Rust voorbij.** Bij een krachttraining, als een rust eindigt, met de volgende set.
- **Vandaag gepland.** De dagelijkse planherinnering, uit tot je hem aanzet onder **{{label planReminder.switch}}** op de pagina **{{label planReminder.pageTitle}}**. Hij noemt de sessies en wedstrijden die voor de dag gepland staan en zwijgt op een lege dag. De telefoon houdt de komende 14 dagen ervan vast, dus als je Veloq 14 dagen niet opent, stoppen ze tot je dat wel doet. Hij komt binnen onder **{{label planReminder.channelName}}**. Meer bij [je training plannen](../../fitness/planning/).

## Wat er wordt verstuurd om er een te maken

Voor een activiteitsmelding worden het pushtoken van de telefoon, je atleet-id en een sleutel die de telefoon maakte een beperkte tijd op onze server bewaard, en de push draagt het soort gebeurtenis en de id's verzegeld onder die sleutel, nooit de zin. De bedrijven die hem bezorgen zien dat er een is verstuurd, niet voor wie hij is of welke activiteit. De zin wordt op de telefoon gebouwd uit je eigen bibliotheek. [Meldingen en wat ze versturen](../advanced/notification-payloads/) is het volledige verhaal.
