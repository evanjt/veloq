---
title: De grafieken lezen
description: Eén baan per stream, de markering die je vinger volgt, de intervaltabel en de zones.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

De grafieken zijn de eerste tab van een activiteit. Elke stream die de activiteit heeft krijgt een baan, en de banen stapelen op één gedeelde as, zodat je met je oog langs de pagina kunt lopen: de heuvel in de hoogtebaan, de hartslag die eronder stijgt.

## Banen

De chips zetten banen aan en uit:

| Chip | Toont |
|---|---|
| Verm | watt |
| HF | hartslag |
| Cad | cadans, in stappen per minuut te voet |
| Snel | voor elke sport die niet als tempo wordt gelezen |
| Tempo | voor hardlopen en wandelen, en voor zwemmen per 100 m of 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| Tempo (hell.) | hellingcorrectietempo, van intervals.icu |
| Hoogte | hoogte |
| Helling | afgevlakt hellingspercentage |
| W'bal | W'-balans, van intervals.icu |
| Temp | de temperatuur van het apparaat |
| {{label chartTypes.airTemp}} | luchttemperatuur |
| {{label chartTypes.feels}} | gevoelstemperatuur |
| {{label chartTypes.wind}} | windsnelheid, met het windstreek op het punt waar je naartoe sleept |
| {{label chartTypes.gust}} | snelheid van windstoten |

De vier weerbanen zijn het weer dat intervals.icu voor de activiteit heeft, dus een activiteit zonder weer heeft zo'n chip niet. Veloq vraagt geen weerdienst. De titel van elke baan eindigt met zijn bron, zodat de temperatuur van het apparaat en die van het weer niet door elkaar raken.

Een chip is er alleen als de activiteit de stream heeft, dus een zwemtraining heeft geen chip Verm, en je krijgt nooit snelheid en tempo samen. Hellingcorrectietempo en W'-balans komen van intervals.icu, dus een activiteit uit een bestand, een opname of een gezondheidsopslag heeft geen van beide.

De eerste keer zie je vermogen voor een sport die dat meet, tempo voor zwemmen en hartslag voor de rest. Minstens één baan blijft aan, en wat je kiest wordt voor elke activiteit bewaard. De hoogte van een baan krimpt naarmate er banen bijkomen, zodat ze allemaal passen.

Elke baan tekent zijn eigen gemiddelde lijn. Snelheid en tempo middelen afstand over bewegingstijd, en een stuk langzamer dan de auto-pauzesnelheid van de sport telt als stilstaan: het blijft buiten de tempolijn en het gemiddelde.

De horizontale as kan afstand of tijd zijn.

## Een punt volgen

Leg een vinger op een grafiek en sleep zijwaarts. Een markering volgt op de kaart. Je hoeft niet eerst ingedrukt te houden. Omhoog of omlaag slepen scrolt de pagina nog steeds. Een tik zet een punt vast.

Heeft een lange activiteit meer metingen dan de grafiek pixels heeft, dan houdt elke pixel zijn eerste, laagste, hoogste en laatste waarde, zodat de piek van een sprint niet wordt weggepoetst.

De grafiek kan op volledig scherm, wat een telefoon in landschap draait. **Gegevens tonen** geeft dezelfde grafiek als tabel, en dat is ook wat een schermlezer voorleest.

{{walk activity-charts}}

## Intervallen en ronden

Onder de banen staat een tabel, met als kop Intervallen of Ronden, afhankelijk van wat de items zijn, met per item afstand, tijd, snelheid of tempo, hartslag en vermogen. Chips erboven geven het aantal en de totale tijd per zone. Tik op een rij en het bereik ervan wordt op de kaart gemarkeerd. Tik nog eens om het te wissen. De tabel staat open, niet opgevouwen.

## Zones

Eén rij toont vooraf de tijd die je in elke zone doorbracht. Tik erop voor de volledige pagina.

{{walk activity-zones}} Waar de grenzen vandaan komen, en waarom een hartslag op een grens telt waar hij telt, staat in [tijd in zones](../../maps-and-charts/advanced/time-in-zones/).
