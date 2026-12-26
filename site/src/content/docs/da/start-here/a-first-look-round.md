---
title: Et første kig rundt
description: De fem faner, hvad der ligger på hver, og hvor indstillingerne er.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Uanset hvordan du kom ind, lander du på de samme fem faner nederst. Her er, hvad der ligger på hver. Du behøver ingen rundvisning, men det sparer lidt tryk.

## {{label navigation.feed}}

{{walk tab-feed}}

Dine aktiviteter, nyeste først, hver som et kort med kort, distance, tid og en bjælke, der viser, hvor længe du var i hver zone. Træk ned for at synkronisere, skriv i søgefeltet for at finde en på navn, og åbn filtrene for at indsnævre efter dato, distance, varighed, sport eller etiket. Tryk på et kort for at åbne aktiviteten. Hold det nede for en menu.

## {{label navigation.map}}

{{walk tab-map}}

Alle aktiviteter på ét kort. Prikkerne klumper sammen, når de ligger tæt, og sporene tegnes, når du zoomer ind. Det er på kortet, varmekortet bor, og hvor strækninger dukker op, når Veloq har fundet nogle. Se [kort og grafer](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Fire sider, du swiper imellem: **Fitness** (fitness og træthed over tid), **Calendar**, **Performance** (dine bedste indsatser ved hver varighed) og **Trends**. Se [fitnessvidenskab](../../fitness/). Et bibliotek uden hverken en intervals.icu-konto eller en velværekilde åbner på **Calendar**, som ikke kræver nogen af dem.

## {{label navigation.insights}}

{{walk tab-insights}}

En kort liste over ting, der er værd at vide, valgt af regler, der kører på din telefon: en ny rekord på en strækning, en fitnessmilepæl, denne uge mod sidste. Der er også lister over dine ruter og strækninger. Se [ruter og strækninger](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Rækkerne er grupperet efter formål: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** og **{{label settings.groupKeeps}}**, som rummer ruter og strækninger, backup, forbundne computere og import. Din konto er den øverste række. Nær bunden afspiller **{{label settings.appTour}}** en kort rundvisning i appen, og **{{label settings.releaseNotes}}** viser, hvad der er ændret.

## Hvor du kan gå hen herfra

- Vælg én strækning, du ofte cykler eller løber, og åbn dens side.
- Slå [backup](../../data/) til, før du får brug for den.
- Kom tilbage til [måderne at komme ind på](../ways-in/), når du vil tilføje en kilde.
