---
title: Feedet
description: Listen over aktiviteter på den første fane, kortet øverst og hvad hvert kort rummer.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

Fanen **{{label navigation.feed}}** er der, hvor Veloq åbner. Nyeste først, så langt tilbage som du har synkroniseret.

{{walk tab-feed}}

## Listen

Scroll, og ældre aktiviteter indlæses. Træk ned, og Veloq synkroniserer. Optageknappen viger af vejen, når du scroller ned, og kommer tilbage, når du scroller op.

## Oversigtskortet

Øverst sidder et kort med ét hovedtal og en linje, du kan trække en finger langs. Den lille knap øverst til højre viser perioden, 1W, 1M, 3M, 6M eller 1Y. Tryk på den for at gå til den næste, og 1Y går tilbage til 1W. Den åbner på 1M. Under kortets linje er op til fire mindre tal. Tryk på et, så åbner dets diagram. Hvilke tal der vises, vælger du selv i **{{label settings.summaryCard}}** under Indstillinger. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Hvis ingen af dine kilder har pulsvariabilitet, hvilepuls eller vægt, udelades de tal i stedet for at blive vist tomme.

Et bibliotek uden fitnesskilde har intet at tegne, så kortet starter med ugens tid i timer og minutter, med ugens antal aktiviteter og din vægt ved siden af og ingen linje. En uge uden aktivitet står som 0 min. Uden fitness og uden noget i biblioteket er kortet skjult. Vælg et eget hovedtal i **{{label settings.summaryCard}}**, så gælder det valg.

## Et kort

Hver aktivitet er ét kort:

- et billede af sporet, eller intet, når der ikke er GPS, og et mindre kort i stedet
- sporten, navnet og datoen samt kildens navn, når den ikke kom fra intervals.icu
- distance, bevægelsestid og højdemeter. Et tal, der er nul, udelades
- en bjælke over den tid, du brugte i hver zone, op til syv, efter effekt hvor sporten har den og ellers efter puls
- gennemsnitstempo først for en løbe-, gå-, vandre- eller svømmetur, derefter belastning, gennemsnitspuls og gennemsnitseffekt

To chips kan sidde på et kort. Den ene siger, at du satte en rekord på en rute, eller hvor langt bag din bedste tid du lå. Den anden siger, at en strækning på den er en rekord eller en forbedring. Tryk på en af dem for at åbne den del af aktiviteten.

Et styrkepas får et kort over trænede muskler i stedet for et kort. En download, der fejlede, siger det på kortet, med en prøv igen.

## Hold på et kort

Hold på et kort, så åbner en menu: se detaljer, del, redigér kortets tal, vælg en kortstil for netop den aktivitet, slå 3D-terræn til og nulstil det hele til standard. Del er der kun, når intervals.icu har navngivet aktiviteten, og det, der deles, er den sides link.

## Den første opstart

Med et tomt bibliotek siger feedet, hvad det venter på: den første download, et login, en sat-på-pause synkronisering eller at der endnu ikke er noget. Hver af dem har en knap til næste skridt.

## Hvad feedet ikke har

Der er ingen kalender i feedet. Dagens planlagte træning står på Insights' første side, og årets kalender er under Fitness. Der er heller ingen totalrække, kun et antal, mens du filtrerer. Se [find en aktivitet](../finding-an-activity/).
