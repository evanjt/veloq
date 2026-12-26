---
title: Le pagine di analisi
description: Cosa calcolano Volume, Curves, Zones, Periods ed Explore su un computer, e i limiti e le regole dietro ogni cifra.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Le pagine di analisi stanno nel gruppo **{{label connectPage.nav.analysis}}** della barra laterale. Leggono la stessa libreria del telefono e aggiungono le scelte per cui uno schermo largo è comodo: qualsiasi periodo, più sport insieme, e ogni scelta conservata nell'indirizzo della pagina, così un segnalibro o un link copiato riapre lo stesso grafico.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** è una settimana, un mese o un anno. **{{label connectPage.volume.measureLabel}}** è tempo, distanza, dislivello, carico o numero di attività. **{{label connectPage.volume.viewLabel}}** sono i totali di ogni intervallo, oppure **{{label connectPage.volume.view.cumulative}}**, che corre lungo tutto l'anno. Le attività senza carico registrato vengono contate a parte, così un totale di carico non si legge mai come se contenessero uno zero.

## Curves

Una curva è il miglior valore che hai tenuto per ogni durata, per un solo sport alla volta: potenza per il ciclismo, passo per corsa e nuoto, frequenza cardiaca per ciclismo e corsa. Una curva del passo in corsa può essere **{{label connectPage.curves.gap}}**.

Un grafico contiene fino a {{fact link.curveWindows}} finestre, ognuna un periodo, quindi quest'anno può stare sopra a {{label connectPage.curves.lastYearSameDates}} dell'anno scorso. Una finestra senza nessuno sforzo lo dice, invece di disegnare una linea piatta.

## Zones

**{{label connectPage.zones.kind}}** è potenza o frequenza cardiaca. Le zone di potenza sono impostate solo per il ciclismo, e ogni altro sport si legge con la frequenza cardiaca. Il tempo in ogni zona è raggruppato per settimana o per mese e mostrato come tempo o come quota. Le zone sono quelle delle Impostazioni, quindi cambiare una soglia sposta ciò che questa pagina conta. [Soglie e zone](../../../fitness/advanced/thresholds-and-zones/) dice da dove vengono.

## Periods

Due periodi affiancati, **{{label connectPage.periods.a}}** e **{{label connectPage.periods.b}}**, con il totale di ogni cifra e la variazione tra i due. **{{label connectPage.periods.swap}}** li scambia.

I pannelli del tempo nelle zone e delle curve leggono un solo sport, scelto sopra di loro e conservato nell'indirizzo. La pagina parte dallo sport con più tempo sui due periodi. Il ciclismo si legge con la potenza. Corsa e nuoto si leggono con la frequenza cardiaca per le zone e con il passo per la curva.

Un segno viene disegnato solo quando la variazione supera una banda morta propria di ogni cifra: forma fisica (fitness) e fatica devono muoversi di più di un punto, e la forma del doppio, perché è la differenza delle due. La percentuale è la variazione sul totale precedente, arrotondata a un numero intero, e viene omessa quando il totale precedente è zero.

Fatica, forma, dislivello e carico non portano né bene né male, perché una cifra più alta non è né l'uno né l'altro. La fitness, e le ore, le attività e la distanza di una settimana, sì.

Quando uno dei due periodi non è tutto sul telefono, la pagina dice **{{label connectPage.periods.partial}}** Il totale di ciò che il telefono ha non è il totale del periodo, quindi un confronto con quel totale sarebbe un cambiamento che non hai mai fatto.

## Explore

**{{label connectPage.explore.xAxis}}** e **{{label connectPage.explore.yAxis}}** prendono ciascuno una di tredici cifre, e l'asse orizzontale può essere invece **{{label connectPage.explore.figure.date}}**, che disegna una cifra nel tempo. La lettura contiene le {{fact link.exploreMostActivities}} attività più recenti del periodo, quindi un periodo ampio su una libreria grande disegna le più recenti.

La linea è un adattamento ai minimi quadrati ordinari, `y = a + bx`. La dispersione accanto dice quanto i punti stanno lontani dalla linea: la radice quadrata della somma dei quadrati degli scarti divisa per il numero di punti meno due. Una linea per una sola coppia le adatta esattamente, quindi la loro dispersione è zero. Nessuna linea viene disegnata per un solo punto, o quando tutti i punti hanno lo stesso valore orizzontale.

Tre delle cifre sono di intervals.icu, e Veloq non ne calcola nessuna: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** e **{{label connectPage.explore.figure.decoupling}}**. Un'attività che intervals.icu non ha resta vuota per tutte e tre, non a zero.
