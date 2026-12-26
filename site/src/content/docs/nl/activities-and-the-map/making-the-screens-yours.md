---
title: De schermen naar je hand zetten
description: Welke blokken elk scherm toont, in welke volgorde en hoe je dat verandert.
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

Niet iedereen wil hetzelfde scherm. Een zwemmer heeft niets aan een vermogensbaan, en een hardloper heeft geen cadans nodig op elke feedkaart. De meeste schermen laten je kiezen wat ze tonen.

## Schermen bewerken

Open Instellingen en dan **{{label layout.editScreens}}**. Kies een scherm, zet dan zijn blokken aan of uit en verplaats ze omhoog of omlaag. **{{label common.done}}** slaat op, **{{label common.cancel}}** laat het zoals het was en **{{label layout.reset}}** zet het terug.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Je kunt er ook vanaf het scherm zelf komen: het menu van een ingedrukte feedkaart, een opmerking onderaan de grafieken die zegt hoeveel blokken verborgen zijn, en de schermen voor sectie, route, fitness en activiteit hebben elk een ingang, die van de activiteit in het menu bovenaan.

Wat je kunt bewerken:

- **Sectie**- en **route**pagina's: hun blokken. Het prestatieblok van een sectie is altijd zichtbaar.
- **Fitness**: zijn blokken.
- **Activiteit**: de grafieken zijn altijd zichtbaar. Zones en de statistiekkaarten kunnen aan of uit, maar hun volgorde verandert niet. Dertien grafiekbanen staan uit tot je ze kiest, en hun volgorde verandert wel.
- **Feedkaart**: afstand, duur en hoogte. Duur is altijd zichtbaar.
- **Inzichten**: welke categorieën verschijnen. Ze kunnen worden verborgen maar niet herordend.

Een categorie met een sport (records, trends, routes, efficiëntietrends, verouderde records en sectiewijzigingen) opent een pagina met een onderdeel Sporten. Dat heeft één schakelaar per sportfamilie in je bibliotheek, allemaal aan om mee te beginnen. Een familie uitzetten haalt zijn rijen uit die categorie, en uit de Inzichten-widget. Een bibliotheek met één familie toont geen schakelaars.

## De samenvattingskaart

De kaart bovenaan de feed heeft een eigen pagina, **{{label settings.summaryCard}}**: of je hem toont, of je zijn sparkline toont en welke cijfers hij draagt. Zie [de feed](../the-feed/).
