---
title: Een bron verwijderen
description: Wat het verwijderen van een bron stopt, wat het laat staan en het ene dat het wist.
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

Je kunt een bron op elk moment eraf halen, één voor één. De bibliotheek staat op je telefoon, dus verwijderen verandert wat de bibliotheek blijft ontvangen, niet wat hij al bevat.

## Wat blijft staan

Elke activiteit en elk cijfer dat de bron bracht blijft staan en telt nog mee in je secties, records en heatmap. intervals.icu verwijderen haalt je ritten niet van de telefoon, en Garmin verwijderen haalt je Garmin-ritten er niet af.

## Wat de bevestiging je vertelt

{{gallery source-detail intervals}}

De pagina van de bron heeft een rij, **{{label sources.remove}}**, die hem verwijdert. Hij vraagt één keer om bevestiging en noemt, voor die bron:

- wat stopt: geplande trainingen, zoeken, uploads, meldingen, hoe je je voelde, en weer en andere activiteitscijfers, waar ze van alleen die bron komen
- geplande trainingen vanaf vandaag, die niet meer worden getekend tot je intervals.icu weer toevoegt. Voorbije dagen houden wat ervoor gepland was, en de ontvangen evenementen blijven op de telefoon bewaard
- opnames die op upload wachten, die worden geweigerd
- hoeveel activiteiten een andere bron ook heeft, en hoeveel in geen andere zitten en op de telefoon blijven
- het plan in de pas houden, dat stopt. Je eigen items blijven, en de al verstuurde evenementen ook. Op intervals.icu wordt niets verwijderd
- de profielgegevens en drempels die hij leverde, het enige dat wordt gewist

Garmin verwijderen wist ook de sleutel van de telefoon. De sleutel blijft bij Garmin werken tot je hem daar verwijdert. Een OAuth-aanmelding bij intervals.icu verwijderen beëindigt ook de toegang van Veloq bij intervals.icu, waardoor andere telefoons met het account worden uitgelogd. Is intervals.icu niet te bereiken om dat te beëindigen, dan zegt Veloq het en kun je de toegang verwijderen in de instellingen van intervals.icu.

## Weer toevoegen

Een verwijderde bron blijft in de lijst staan, gemarkeerd als verwijderd, met zijn activiteiten erbij. Hem kiezen opent het toevoegblad, en hem opnieuw toevoegen gebruikt dezelfde rij opnieuw. Garmin heeft een nieuwe sleutel nodig.

## Gezondheidsopslag

Health Connect of Apple Health verwijderen laat de trainingen staan. Een training in de gezondheidsapp verwijderen haalt hem daarentegen uit Veloq, tenzij je er iets aan hebt toegevoegd.

Een horloge aan een kabel is geen bron die je toevoegt of verwijdert. Zet **{{label experimental.usbWatch.title}}** uit op de pagina met experimentele functies om het te stoppen, en wat het bracht blijft, zoals bij elk bestand. Zie [Een Garmin-horloge aan een kabel](../garmin-watch-cable/).

Voor wat elke bron geeft, zie [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [bestanden](../files-and-whole-exports/), [Apple Health](../apple-health/) en [Health Connect](../health-connect/).
