---
title: Garmin
description: Læs dine Garmin-aktiviteter og din wellness med en nøgle, du laver i Garmin Connect, alene eller ved siden af intervals.icu.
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

Nogle Garmin-aktiviteter når aldrig frem til intervals.icu, og nogle kommer uden deres data. Med en Garmin-nøgle kan Veloq læse dem direkte fra Garmin. Den henter hver aktivitet tilbage til din første, og din wellness.

## At lave nøglen

Du laver nøglen i Garmin Connect. Veloqs Garmin-ark linker til siden, tager imod den nøgle, du indsætter, og siger med det samme, om Garmin tog imod den, om den blev kopieret hel, og om den kan læse dine aktiviteter. Nøglen bliver på telefonen og sendes kun til Garmin. Brug den inden for Garmins vilkår.

## Alene eller ved siden af intervals.icu

Den kræver ingen intervals.icu-konto. Hvis du også logger ind med intervals.icu, bliver nøglen føjet til ved siden af og erstatter den aldrig, så intervals.icu's advarsler og kalender forbliver slået til. Aktiviteter, som intervals.icu ikke har, gemmes i dit bibliotek og vises på dine lister, men ændrer ikke konditionstallene. Hvis begge har aktiviteter på de samme dage, men næsten ingen matcher, advarer listen Kilder om, at hver aktivitet kan vises to gange.

## Hvornår den opdaterer

Garmin sender ingen push. Veloq henter, når appen åbner og ved opdatering, og i baggrunden, så en aktivitet fra i morges er der, når du åbner appen, men ikke i det sekund, den slutter. Den første hentning går tilbage en måned ad gangen og kan tage et stykke tid. Du kan sætte den på pause fra dens side under Baggrundsjobs, og Genoptag fortsætter fra den måned, den nåede. En pause holder, til du ophæver den, og opdatering ophæver den ikke. Annuller kørsel afslutter det igangværende gennemløb uden pause. Hvis Garmin afviser nøglen, tilbyder siden Åbn Garmin-siden, hvor du udskifter den. Detaljerne står i [sådan virker synkronisering](../advanced/how-sync-works/).

## At fjerne den

Når du fjerner Garmin, slettes nøglen fra telefonen, og alle de aktiviteter, den har hentet, bliver. Du skal bruge en ny nøgle for at forbinde igen, og den gamle virker stadig hos Garmin, til du sletter den dér. En aktivitet, du sletter på Garmin, bliver ikke fjernet fra Veloq. Se [at fjerne en kilde](../removing-a-source/).
