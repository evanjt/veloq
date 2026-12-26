---
title: Visning, enheder og sprog
description: Lys og mørk, metrisk og imperial, hvordan form vises, din hovedsport og de sprog, Veloq taler.
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** er den første række under Udseende i Indstillinger.

{{walk settings-display}}

## Tema

**System**, **Light** eller **Dark**. System følger telefonen.

## Enheder

**{{label settings.units}}**: Auto, Metric eller Imperial. Auto følger enhedsindstillingen på intervals.icu, hvis du har en. Ellers følger den telefonen, og hvis telefonen ikke siger noget, regionen: USA, Liberia og Myanmar er imperial.

## Form

**{{label settings.formDisplay}}** vælger, hvordan form skrives: Auto, som et absolut tal eller som en procent. Form kommer fra intervals.icu, så rækken vises kun, når en tilsluttet kilde giver kondition. Har biblioteket ingen, vises den ikke.

## Hovedsport

**{{label settings.primarySport}}**: cykling, løb eller svømning. Den sport, Veloq behandler som din.

## Sprog

**{{label settings.language}}** viser dansk, tysk (Tyskland og Schweiz), engelsk (Australien, Storbritannien og USA), spansk (Spanien og Latinamerika), fransk, italiensk, japansk, hollandsk, polsk, portugisisk (Portugal og Brasilien) og forenklet kinesisk, samt **System**, som følger telefonen. Det er i alt sytten, når hver regionale version tælles med. Den australske engelsk og den schweiziske tysk er med vilje skrevet med lokal tone.

## Læs det på din måde

Teksten følger den størrelse, du har sat på telefonen. Taltabeller, diagramtekster og fanebjælken holder op med at vokse ved 1,3 gange, så de forbliver læsbare og på plads. Ud over det mister tabellerne en kolonne, og fra dobbelt størrelse går de til én. Knapper er mindst 44 point på en iPhone og 48 på Android. Reducer bevægelse følges, kort inklusive. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Diagrammer læser deres punkter op for en skærmlæser, og **Show data** viser ethvert diagram som en tabel. Klyngeprikker på kortet bliver læst op med deres antal.

På en tablet eller en foldet telefon sætter kortsiderne arket ved siden af kortet, og på iOS drejer de vinduer med enheden. Telefoner bliver stående, bortset fra et diagram i fuld skærm.
