---
title: Di chi è il numero
description: Quando un dato è di intervals.icu e quando l'ha calcolato Veloq sul tuo telefono, e cosa non ottieni senza intervals.icu.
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

I numeri dell'allenamento valgono quanto la loro fonte, quindi Veloq segue una sola regola, e spiega gran parte di ciò che vedi nella scheda {{label navigation.fitness}}.

## La regola

Carico, intensità, forma fisica, fatica e freschezza vengono da intervals.icu, oppure restano vuoti. Veloq non li calcola sul telefono. Un'attività che intervals.icu non ha non ha carico, e Veloq non mostra nessun dato per lei invece di uno zero.

{{walk tab-fitness}}

| La tua libreria | Carico e intensità | Fitness, fatica e forma | Tempo nelle zone | Curve |
| --- | --- | --- | --- | --- |
| Solo intervals.icu | di intervals.icu | di intervals.icu | di intervals.icu | di intervals.icu |
| intervals.icu e altre fonti | di intervals.icu dove ha l'attività, nessuno per il resto | di intervals.icu | di intervals.icu dove ha l'attività, di Veloq per il resto | di intervals.icu, con i migliori delle altre attività sovrapposti |
| Senza intervals.icu | nessuno | nessuna | di Veloq, rispetto alle zone che hai impostato tu o una fonte | di Veloq, sul telefono |

Se intervals.icu ha un'attività, i suoi dati per quell'attività vincono sempre. Veloq non li scavalca mai.

Veloq conta da sé il tempo in ogni zona solo dove una fonte ha dato le zone e, per la potenza, la FTP. Senza, un'attività non mostra tempi di zona.

## Cosa non ottieni senza intervals.icu

Veloq non calcola tutto ciò che calcola intervals.icu. Senza intervals.icu nella tua libreria, queste cose mancano, e l'app le omette invece di tirare a indovinare:

- carico, intensità, potenza normalizzata, efficienza e disaccoppiamento di un'attività
- fitness, fatica, forma e ramp rate
- la curva del passo corretto per la pendenza, e il canale corretto per la pendenza su una corsa
- bilancio del W', TRIMP, sforzo, recupero della frequenza cardiaca e meteo
- ogni modello di potenza, compresi potenza critica e W′
- un punteggio del sonno da Apple Health o Health Connect, perché nessuno dei due ne dà uno
- dolori, fatica, stress, umore e motivazione

Niente di tutto questo ti impedisce di usare la scheda. Totali, calendario, curve, migliori sforzi e benessere ci sono comunque.

## Dove si fa tecnico

[Come si conta il tempo nelle zone](../advanced/how-a-ride-is-scored/) e [Quale dato vince](../../sources/advanced/which-figure-wins/) danno l'aritmetica e l'ordine delle fonti.
