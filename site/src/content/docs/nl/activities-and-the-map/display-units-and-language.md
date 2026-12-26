---
title: Weergave, eenheden en taal
description: Licht en donker, metrisch en imperiaal, hoe vorm wordt getoond, je hoofdsport en de talen die Veloq spreekt.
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

**{{label settings.display}}** is de eerste rij onder Weergave in Instellingen.

{{walk settings-display}}

## Thema

**Systeem**, **Licht** of **Donker**. Systeem volgt de telefoon.

## Eenheden

**{{label settings.units}}**: Auto, Metrisch of Imperiaal. Auto volgt de eenheideninstelling op intervals.icu als je die hebt. Anders volgt het de telefoon, en waar de telefoon niets zegt, de regio: de Verenigde Staten, Liberia en Myanmar zijn imperiaal.

## Vorm

**{{label settings.formDisplay}}** kiest hoe vorm wordt geschreven: Auto, als absoluut getal of als percentage. Vorm komt van intervals.icu, dus de rij verschijnt alleen als een verbonden bron fitness levert. Heeft de bibliotheek geen zulke bron, dan wordt hij niet getoond.

## Hoofdsport

**{{label settings.primarySport}}**: fietsen, hardlopen of zwemmen. De sport die Veloq als de jouwe behandelt.

## Taal

**{{label settings.language}}** noemt Deens, Duits (Duitsland en Zwitserland), Engels (Australië, VK en VS), Spaans (Spanje en Latijns-Amerika), Frans, Italiaans, Japans, Nederlands, Pools, Portugees (Portugal en Brazilië) en vereenvoudigd Chinees, en **Systeem**, dat de telefoon volgt. Dat zijn er zeventien in totaal, als je elke regionale versie meetelt. Het Australisch Engels en het Zwitserduits zijn met opzet in een lokale stem geschreven.

## Lezen zoals jij wilt

Tekst volgt de grootte die je op de telefoon instelt. Getalrasters, grafiekteksten en de tabbalk groeien niet verder dan 1,3 keer, zodat ze leesbaar blijven en op hun plek. Daarboven verliezen rasters een kolom, en vanaf tweemaal de grootte worden ze er één. Knoppen zijn minstens 44 punten op een iPhone en 48 op Android. Beperk beweging wordt gevolgd, kaarten inbegrepen. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Grafieken spreken hun punten uit voor een schermlezer, en **Gegevens tonen** geeft elke grafiek als tabel. Clusterstippen op de kaart worden aangekondigd met hun aantal.

Op een tablet of een uitgeklapte telefoon zetten kaartpagina's het blad naast de kaart, en op iOS draaien die vensters mee met het apparaat. Telefoons blijven rechtop, behalve een grafiek op volledig scherm.
