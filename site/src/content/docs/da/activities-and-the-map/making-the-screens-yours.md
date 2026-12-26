---
title: Gør skærmene til dine egne
description: Hvilke blokke hver skærm viser, i hvilken rækkefølge, og hvordan du ændrer det.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Ikke alle vil have den samme skærm. En svømmer har ingen brug for et effektspor, og en løber behøver ikke kadence på hvert feedkort. De fleste skærme lader dig vælge, hvad de viser.

## Edit screens

Åbn Indstillinger og derefter **{{label layout.editScreens}}**. Vælg en skærm, slå så dens blokke til eller fra og flyt dem op eller ned. **{{label common.done}}** gemmer, **{{label common.cancel}}** lader den være, som den var, og **{{label layout.reset}}** sætter den tilbage.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Du kan også nå det fra selve skærmen: feedkortets holde-menu, en note nederst i diagrammerne om, hvor mange blokke der er skjult, og stræknings-, rute-, fitness- og aktivitetsskærmene har hver en vej ind, aktivitetens i dens headermenu.

Det kan redigeres:

- **Strækning**- og **rute**-sider: deres blokke. En stræknings præstationsblok vises altid.
- **Fitness**: dens blokke.
- **Aktivitet**: diagrammerne vises altid. Zoner og statistikkortene kan slås til eller fra, men deres rækkefølge ændres ikke. Tretten diagramspor er slået fra, til du vælger dem, og deres rækkefølge kan ændres.
- **Feedkort**: distance, varighed og højdemeter. Varighed vises altid.
- **Insights**: hvilke kategorier der vises. De kan skjules, men ikke omordnes.

En kategori, der bærer en sport (rekorder, tendenser, ruter, effektivitetstendenser, forældede rekorder og strækningsændringer), åbner en side med en sektion Sports. Den har én kontakt for hver sportsfamilie i dit bibliotek, alle slået til fra start. Slår du en familie fra, falder dens rækker ud af den kategori og af Insights-widgetten. Et bibliotek med én familie viser ingen kontakter.

## Oversigtskortet

Kortet øverst i feedet har sin egen side, **{{label settings.summaryCard}}**: om det skal vises, om dets minidiagram skal vises, og hvilke tal det bærer. Se [feedet](../the-feed/).
