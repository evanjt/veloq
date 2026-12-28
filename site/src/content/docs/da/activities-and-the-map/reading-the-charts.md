---
title: Læs diagrammerne
description: Ét spor pr. datastrøm, markøren der følger din finger, intervaltabellen og zonerne.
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

Diagrammerne er den første fane i en aktivitet. Hver datastrøm, aktiviteten har, får et spor, og sporene stables på én fælles akse, så du kan lade blikket løbe ned over siden: bakken i højdesporet og pulsen, der stiger under den.

## Spor

Chipsene slår spor til og fra:

| Chip | Viser |
|---|---|
| Power | watt |
| HR | puls |
| Cad | kadence, i skridt i minuttet til fods |
| Speed | for alle sportsgrene, der ikke læses som tempo |
| Pace | for løb og gang, og for svømning pr. 100 m eller 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | hældningsjusteret tempo, fra intervals.icu |
| Elev | højde |
| Grade | udglattet stigning |
| W'bal | W'-balance, fra intervals.icu |
| Temp | enhedens temperatur |
| {{label chartTypes.airTemp}} | lufttemperatur |
| {{label chartTypes.feels}} | følt temperatur |
| {{label chartTypes.wind}} | vindhastighed, med vindens verdenshjørne i det punkt, du trækker til |
| {{label chartTypes.gust}} | vindstødenes hastighed |

De fire vejrspor er det vejr, intervals.icu har for aktiviteten, så en aktivitet uden vejr har ikke den chip. Veloq spørger ingen vejrtjeneste. Hvert spors titel ender med dets kilde, så enhedens temperatur og vejrets ikke forveksles.

En chip er der kun, når aktiviteten har datastrømmen, så en svømmetur har ingen Power-chip, og du får aldrig fart og tempo sammen. Hældningsjusteret tempo og W'-balance kommer fra intervals.icu, så en aktivitet fra en fil, en optagelse eller et sundhedslager har ingen af dem.

Første gang ser du effekt for en sport, der måler den, tempo for en svømmetur og puls for resten. Mindst ét spor bliver slået til, og dit valg gælder for alle aktiviteter. Sporenes højde skrumper, når der kommer flere til, så de alle er der plads til.

Hvert spor tegner sin egen gennemsnitslinje. Fart og tempo er gennemsnit af distance over bevægelsestid, og et stræk langsommere end sportens auto-pause-fart tæller som stoppet: det er udeladt af tempolinjen og gennemsnittet.

Den vandrette akse kan være distance eller tid.

## Følg et punkt

Læg en finger på et diagram og træk sidelæns. En markør følger med på kortet. Du behøver ikke holde først. Træk op eller ned scroller stadig siden. Et tryk fastgør et punkt.

Når en lang aktivitet har flere målinger, end diagrammet har pixels, beholder hver pixel sin første, laveste, højeste og sidste, så en spurts top ikke bliver glattet væk.

Diagrammet kan gå i fuld skærm, hvilket drejer en telefon til landskab. **Show data** giver det samme diagram som en tabel, hvilket også er det, en skærmlæser læser.

{{walk activity-charts}}

## Intervaller og omgange

Under sporene er en tabel med overskriften Intervals eller Laps, alt efter hvad rækkerne er, med distance, tid, fart eller tempo, puls og effekt for hver. Chips over den giver antal og samlet tid pr. zone. Tryk på en række, så bliver dens stræk markeret på kortet. Tryk igen for at fjerne det. Tabellen er åben, ikke foldet væk.

## Zoner

Én række viser en forhåndsvisning af tiden i hver zone. Tryk på den for hele siden.

{{walk activity-zones}} Hvor grænserne kommer fra, og hvorfor en puls på en grænse tæller, som den gør, står i [tid i zoner](../../maps-and-charts/advanced/time-in-zones/).
