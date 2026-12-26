---
title: Curve e migliori prestazioni
description: Le curve di potenza e passo nella pagina Prestazioni, e la schermata delle migliori prestazioni che elenca i tuoi record.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

La pagina {{label fitnessScreen.places.performance}} risponde alla domanda "qual è il meglio che so fare?", per ogni durata di sforzo tutte insieme.

{{walk tab-fitness}}

## La curva

Scegli uno sport e un intervallo. La **{{label stats.powerCurve}}** (ciclismo) disegna la tua migliore potenza per ogni durata, da pochi secondi a un paio d'ore, lungo il fondo. Gli sforzi brevi stanno a sinistra, quelli lunghi a destra, quindi uno sprinter forte e un buon cronoman hanno linee di forma diversa. Passa ai watt per chilogrammo se Veloq conosce il tuo peso.

La corsa ha una **{{label stats.paceCurve}}** nello stesso modo, con la distanza al posto della durata, e il nuoto ne ha una sua. Tocca un punto per aprire l'attività che l'ha stabilito.

Sulla curva ci sono due cose:

- Una **linea FTP** tratteggiata, con l'etichetta "FTP setting". Legge l'FTP nelle impostazioni sport di intervals.icu.
- Un **modello**, con la potenza critica (CP) e W' (D' per la corsa). Sono i modelli di intervals.icu, mostrati solo dove fornisce la curva. Veloq non ne adatta nessuno di suo, quindi una curva calcolata sul telefono mostra i tuoi migliori risultati e nessun modello.

Il grafico dice chiaramente quando la curva è stata calcolata sul telefono dalle tue attività.

**FTP stimata** (eFTP) è la cifra fornita da intervals.icu, e resta vuota senza.

Per la corsa, un interruttore **passo corretto per la pendenza** sostituisce la curva con quella di intervals.icu. Veloq non ne calcola una propria, quindi senza intervals.icu non c'è niente da mostrare.

## Migliori prestazioni

Tocca il trofeo in alto nella scheda Forma per aprire **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Scegli un periodo (da una settimana a sempre) e ottieni una scheda per ogni sport:

- **Ciclismo:** da 5 secondi a 2 ore. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Corsa:** da 400 m alla maratona, compresi il miglio e la mezza maratona. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Nuoto:** da 100 m a 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Il ciclismo apre con i watt, corsa e nuoto con il tempo. Una riga apre l'attività che l'ha stabilita. Uno sport che la tua libreria non ha mai contenuto non ha scheda: un runner vede solo la corsa, e il ciclismo compare appena un'attività di ciclismo porta la potenza. Una libreria senza nessuno dei tre mostra una sola riga.

Un risultato nuovo dall'ultima volta che hai guardato è segnalato: il trofeo brilla, il chip del periodo è evidenziato, il valore sulla riga brilla in oro e la data prende il colore del record. Un lettore di schermo sente "{{label common.newBest}}" su quella riga. Una riga sotto i chip riporta "{{label bestEffortsScreen.newSince_other}}" con gli sport che ne hanno uno, oppure "{{label bestEffortsScreen.nothingNew}}". Un risultato è nuovo solo quando ora lo detiene un'altra attività, quell'attività è iniziata entro una settimana dalla tua ultima visita o dopo, e la sua cifra batte quella che avevi visto. La storia più vecchia che arriva sul telefono in seguito non viene segnalata, e un risultato che esce dalla sua finestra, una cifra calcolata più alta o una finestra che si svuota non abbassano la cifra che avevi visto.

Una scheda sperimentale **{{label bestEffortsScreen.climbingBests}}** si può attivare nelle funzioni sperimentali. Vedi [funzioni sperimentali](../../data/advanced/experimental-features/).

## Sull'attività

Un'attività che detiene un migliore dell'ultimo anno o di sempre, o che lo ha detenuto, lo elenca nella sua prima pagina sotto **{{label activityDetail.bestHeld.title}}**. Ogni riga dà il punto di controllo e la cifra, poi se l'attività lo detiene ancora. Un migliore che ha ceduto dice in quale giorno e perché: battuto, attività rimossa, fonte dei dati cambiata, oppure il migliore è uscito dall'anno. Un migliore battuto nomina l'attività che l'ha preso e la apre. Un migliore che Veloq ha visto già detenuto non rivendica nessun giorno d'inizio.

## Il dettaglio

[Curve di potenza e passo](../advanced/power-and-pace-curves/) spiega l'adattamento, le finestre e l'eFTP giornaliera.
