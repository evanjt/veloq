---
title: Display, units and language
description: Light and dark, metric and imperial, how form is shown, your main sport, and the languages Veloq speaks.
sidebar:
  order: 9
claims:
  - says: Every Purpose choice gives the same screen layout today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** is the first row under Appearance in Settings.

{{walk settings-display}}

## Theme

**System**, **Light** or **Dark**. System follows the phone.

## Units

**{{label settings.units}}**: Auto, Metric or Imperial. Auto follows the unit setting on intervals.icu when you have one. Otherwise it follows the phone, and where the phone does not say, the region: the United States, Liberia and Myanmar are imperial.

## Form

**{{label settings.formDisplay}}** chooses how form is written: Auto, as an absolute number, or as a percent. There is a switch beside it for Veloq's own fitness figures. Turn it off and only the figures intervals.icu serves are shown.

## Primary sport

**{{label settings.primarySport}}**: cycling, running or swimming. The sport Veloq treats as yours.

## Purpose

Below the main card is **Purpose**, which suggests a starting point from what is in your library. Today every choice gives the same screens, so there is nothing yet to choose between. Change a screen by hand in [making the screens yours](../making-the-screens-yours/).

## Language

**{{label settings.language}}** lists Danish, German (Germany and Switzerland), English (Australia, UK and US), Spanish (Spain and Latin America), French, Italian, Japanese, Dutch, Polish, Portuguese (Portugal and Brazil) and Simplified Chinese, and **System**, which follows the phone. That is seventeen in all, counting each regional version. The Australian English and Swiss German are written in a local voice on purpose.

## Reading it your way

Text follows the size you set on the phone. Number grids, chart labels and the tab bar stop growing at 1.3 times so they stay readable and in place. Past that, grids lose a column, and from twice the size they go to one. Buttons are at least 44 points on an iPhone and 48 on Android. Reduce motion is followed, maps included. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Charts speak their points to a screen reader, and **Show data** gives any chart as a table. Cluster dots on the map are announced with their count.

On a tablet or an unfolded phone, map pages put the sheet beside the map, and on iOS those windows turn with the device. Phones stay upright, except a chart taken full screen.
