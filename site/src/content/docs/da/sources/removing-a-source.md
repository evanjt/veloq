---
title: At fjerne en kilde
description: Hvad det stopper at fjerne én kilde, hvad det beholder, og den ene ting, det sletter.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Du kan fjerne en kilde når som helst, én ad gangen. Biblioteket ligger på din telefon, så en fjernelse ændrer, hvad biblioteket bliver ved med at modtage, ikke hvad det allerede har.

## Hvad der bliver

Alle aktiviteter og tal, kilden har hentet, bliver og tæller stadig med i dine strækninger, rekorder og varmekort. Når du fjerner intervals.icu, forsvinder dine aktiviteter ikke fra telefonen, og når du fjerner Garmin, forsvinder dine Garmin-aktiviteter ikke.

## Hvad bekræftelsen fortæller dig

{{gallery source-detail intervals}}

På kildens side er der en række, **{{label sources.remove}}**, der fjerner den. Den spørger én gang og viser for den kilde:

- hvad der stopper: planlagte træninger, søgning, uploads, advarsler, hvordan du følte dig, og vejr og andre aktivitetstal, hvor de kun kommer fra den kilde
- planlagte træninger fra i dag og frem, som er skjult, til du tilføjer intervals.icu igen. Dage, der allerede er gået, beholder det, der var planlagt for dem
- optagelser, der venter på at blive uploadet, og som bliver afvist
- hvor mange aktiviteter en anden kilde også har, og hvor mange der ikke findes i nogen anden og bliver på telefonen
- de profiloplysninger og tærskler, den leverede, som er det eneste, der slettes

Når du fjerner Garmin, slettes nøglen også fra telefonen. Nøglen virker stadig hos Garmin, til du sletter den dér. Når du fjerner et OAuth-login til intervals.icu, afsluttes Veloqs adgang også hos intervals.icu, hvilket logger andre telefoner ud, der bruger kontoen. Hvis intervals.icu ikke kan nås for at afslutte den, siger Veloq det, og du kan fjerne adgangen i intervals.icu's indstillinger.

## At tilføje den igen

En fjernet kilde bliver stående på listen, markeret som fjernet, med dens aktiviteter beholdt. Når du vælger den, åbner tilføjelsesarket, og når du tilføjer den igen, bruges den samme række. Garmin kræver en ny nøgle.

## Sundhedslagre

Når du fjerner Health Connect eller Apple Health, bliver deres træninger. Hvis du derimod sletter en træning i sundhedsappen, fjernes den fra Veloq, medmindre du selv har føjet noget til den.

Et ur på et kabel er ikke en kilde, du tilføjer eller fjerner. Slå **{{label experimental.usbWatch.title}}** fra på siden for eksperimentelle funktioner for at stoppe det, og det, det bragte, bliver, som med enhver fil. Se [Et Garmin-ur på et kabel](../garmin-watch-cable/).

Hvad hver kilde giver, kan du se under [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [filer](../files-and-whole-exports/), [Apple Health](../apple-health/) og [Health Connect](../health-connect/).
