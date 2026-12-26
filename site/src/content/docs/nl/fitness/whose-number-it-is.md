---
title: Van wie het cijfer is
description: Wanneer een cijfer van intervals.icu is en wanneer Veloq het op je telefoon uitrekende, en wat je zonder intervals.icu niet krijgt.
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Trainingscijfers zijn zo goed als hun bron, dus Veloq houdt zich aan één regel, en die verklaart het meeste van wat je op de tab {{label navigation.fitness}} ziet.

## De regel

Belasting, intensiteit, fitness, vermoeidheid en vorm komen van intervals.icu, of zijn leeg. Veloq rekent ze niet op de telefoon uit. Een activiteit die intervals.icu niet heeft, heeft geen belasting, en Veloq toont er geen cijfer voor in plaats van een nul.

{{walk tab-fitness}}

| Je bibliotheek | Belasting en intensiteit | Fitness, vermoeidheid en vorm | Tijd in zones | Curves |
| --- | --- | --- | --- | --- |
| Alleen intervals.icu | van intervals.icu | van intervals.icu | van intervals.icu | van intervals.icu |
| intervals.icu en andere bronnen | van intervals.icu waar het de activiteit heeft, geen voor de rest | van intervals.icu | van intervals.icu waar het de activiteit heeft, van Veloq voor de rest | van intervals.icu, met de besten van de andere activiteiten eroverheen |
| Geen intervals.icu | geen | geen | van Veloq, tegen de zones die jij of een bron instelde | van Veloq, op de telefoon |

Heeft intervals.icu een activiteit, dan winnen zijn cijfers voor die activiteit altijd. Veloq overruled het nooit.

Veloq telt de tijd in elke zone alleen zelf waar een bron de zones gaf en, voor vermogen, de FTP. Zonder die toont een activiteit geen zonetijden.

## Wat je zonder intervals.icu niet krijgt

Veloq rekent niet alles uit wat intervals.icu doet. Zonder intervals.icu in je bibliotheek ontbreken deze, en de app laat ze weg in plaats van te gokken:

- belasting, intensiteit, genormaliseerd vermogen, efficiëntie en ontkoppeling voor een activiteit
- fitness, vermoeidheid, vorm en stijgingssnelheid
- de curve van hellingscorrectietempo, en het hellingscorrectiekanaal bij een hardloopronde
- W'-balans, TRIMP, belasting, hartslagherstel en weer
- elk vermogensmodel, kritisch vermogen en W′ inbegrepen
- een slaapscore van Apple Health of Health Connect, want geen van beide geeft er een
- spierpijn, vermoeidheid, stress, stemming en motivatie

Niets hiervan houdt je tegen de tab te gebruiken. Totalen, de kalender, curves, beste inspanningen en welzijn zijn er nog wel.

## Waar het technisch wordt

[Hoe tijd in zones wordt geteld](../advanced/how-a-ride-is-scored/) en [Welk cijfer wint](../../sources/advanced/which-figure-wins/) geven de rekensom en de volgorde van bronnen.
