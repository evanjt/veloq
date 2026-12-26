---
title: Vermogens- en tempocurves
description: Hoe de vermogenscurve en de tempocurves op de telefoon worden uitgerekend, en wat alleen intervals.icu geeft.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Een vermogenscurve beantwoordt één vraag: wat is het meeste vermogen dat je voor elke tijdsduur hebt volgehouden? Een tempocurve beantwoordt hetzelfde voor hardlopen en zwemmen: wat is de snelste tijd waarin je elke afstand deed?

Waar intervals.icu de curves levert, tekent Veloq die van intervals.icu, met zijn vermogensmodellen. Voor activiteiten die intervals.icu niet levert rekent Veloq de curves uit op de telefoon, en dat staat dan op de grafiek.

## De curves

Van elke activiteit bewaart Veloq het beste bij {{fact curves.durations.length}} tijdsduren, van de kortste uitbarsting tot twee uur, en bij {{fact curves.distances.length}} afstanden. Een bibliotheekcurve neemt het beste van elke activiteit in het venster. De vensters zijn de laatste 7, 30, 42, 90, 180 en 365 dagen, en alle tijd.

Veloq leest hooguit {{fact curves.maxRideHours}} uur van één activiteit, want meer dan dat is een opname die is blijven lopen. Een ontbrekende vermogensmeting telt als nul watt. Een meting staat voor de seconden tot de volgende, over het gat dat de klok van de activiteit meestal laat: de middelste stap, of de langste stap van maximaal tien seconden die steeds terugkomt. Een horloge dat alleen bij een verandering schrijft, één tot acht seconden uit elkaar, wordt dus als ononderbroken gelezen. Een langer gat, of één stop van de recorder, is een uitval: dat telt als nul watt voor vermogen en beëindigt de reeks voor hartslag. Bij tempo is een stap sneller dan een mens kan bewegen (12,5 m/s hardlopen, 8 m/s wandelen, 4 m/s zwemmen) een slechte GPS-fix. De inspanning wordt daar onderbroken in plaats van dat de sprong wordt meegeteld. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modellen

Veloq past geen eigen model aan. Waar intervals.icu een curve levert, worden zijn modellen (kritiek vermogen, W′ en de rest, en kritieke snelheid en D′ voor hardlopen) getoond zoals ze zijn verstuurd. Een curve die op de telefoon is uitgerekend toont je besten en geen model. Dat geldt ook voor een geleverde curve waarvan de besten verschoven nadat intervals.icu was verwijderd, want het model beschrijft ze dan niet meer.

## Geschatte FTP

Op de telefoon wordt geen geschatte FTP uitgerekend. Een dag toont het cijfer dat intervals.icu leverde, of niets, en een schatting wordt nooit als je FTP genomen. Hetzelfde geldt voor drempeltempo: een meting is er een die intervals.icu leverde.

Een versie die deze cijfers zelf paste, liet er in sommige bibliotheken een paar achter. De volgende keer dat de cijfers van de bibliotheek worden ververst, ruimt Veloq de kritieke snelheden op die het paste en de drempeltempometingen op dagen met een hardloop- of zwemactiviteit die intervals.icu niet levert. Elke andere meting blijft staan.

## De FTP-lijn

De gestippelde FTP-lijn op de vermogenscurve heet "FTP setting". Hij leest de wielren-FTP die {{label thresholds.title}} toont, uit je sportinstellingen van intervals.icu of uit een activiteitsbestand, en nooit een schatting. Een cijfer dat je onder {{label thresholds.title}} typt verschuift de lijn alleen waar Veloq die activiteit scoorde. Waar intervals.icu de FTP levert, gebeurt dat niet.

## Wat bij intervals.icu blijft

Sommige curves en cijfers zijn altijd alleen van intervals.icu: de curve van aangepast tempo voor hellingen, W′-balans, TRIMP en strain, hartslagherstel en de extra vermogensmodellen. Een bibliotheek zonder intervals.icu toont ze niet.
