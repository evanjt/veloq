---
title: Garmin
description: Je Garmin-activiteiten en welzijn lezen met een sleutel uit Garmin Connect, alleen of naast intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Sommige Garmin-activiteiten bereiken intervals.icu nooit, en sommige komen zonder hun gegevens aan. Met een Garmin-sleutel kan Veloq ze rechtstreeks bij Garmin lezen. Het haalt elke activiteit terug tot je eerste, en je welzijn.

## De sleutel maken

Je maakt de sleutel in Garmin Connect. Het Garmin-blad van Veloq linkt naar die pagina, neemt de sleutel aan die je plakt en zegt meteen of Garmin hem heeft geaccepteerd, of hij helemaal is gekopieerd en of hij je activiteiten kan lezen. De sleutel blijft op de telefoon en gaat alleen naar Garmin. Gebruik hem binnen de voorwaarden van Garmin.

## Alleen, of naast intervals.icu

Er is geen intervals.icu-account voor nodig. Log je ook in met intervals.icu, dan komt de sleutel ernaast en vervangt hem nooit, dus de meldingen en de agenda van intervals.icu blijven aan. Activiteiten die intervals.icu niet heeft, blijven in je bibliotheek en staan in je lijsten, maar veranderen de fitnesscijfers niet. Als beide activiteiten op dezelfde dagen hebben maar er bijna geen overeenkomen, waarschuwt de lijst Bronnen dat elke activiteit dubbel kan verschijnen.

## Wanneer het bijwerkt

Garmin stuurt geen push. Veloq haalt op wanneer de app opent en bij vernieuwen, en op de achtergrond, dus een activiteit van vanochtend is er als je de app opent en niet de seconde dat hij eindigt. Een eerste keer ophalen loopt maand voor maand terug en kan even duren. Het detail staat in [hoe synchroniseren werkt](../advanced/how-sync-works/).

## Eraf halen

Garmin verwijderen wist de sleutel van de telefoon en laat elke activiteit staan die het bracht. Om opnieuw te verbinden heb je een nieuwe sleutel nodig, en de oude blijft bij Garmin werken tot je hem daar verwijdert. Een activiteit die je bij Garmin verwijdert, wordt niet uit Veloq gehaald. Zie [een bron verwijderen](../removing-a-source/).
