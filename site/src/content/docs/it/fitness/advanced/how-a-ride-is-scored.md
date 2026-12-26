---
title: Come si contano i tempi nelle zone
description: Come Veloq conta sul telefono il tempo in ogni zona per un'attività che intervals.icu non possiede, e perché non calcola nessun carico.
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

Quando intervals.icu possiede un'attività, il suo carico, la sua intensità e i suoi tempi nelle zone sono di intervals.icu, e Veloq li mostra così come sono. Per ogni altra attività (un file importato, una registrazione dal telefono, un'attività da una chiave Garmin) Veloq non calcola né carico, né intensità, né potenza normalizzata, né efficienza, né disaccoppiamento, e non mostra nessuna cifra invece di uno zero. Una sola cosa la conta da sé: il tempo passato in ogni zona. Questa pagina dà l'aritmetica.

## I secondi

Un registratore può annotare una lettura ogni secondo o ogni pochi secondi. Veloq distribuisce ogni lettura sui secondi fino alla successiva, così un registratore che annota ogni pochi secondi li conta comunque tutti. Una pausa più lunga di {{fact rideScore.holdSeconds}} secondi è una sosta del registratore, e nulla di essa conta come movimento.

## Tempo nelle zone

Ogni secondo di potenza finisce in una zona, fino a {{fact rideScore.zoneSlots}}, e ogni secondo di frequenza cardiaca in una zona di frequenza cardiaca. I limiti sono i tuoi dove li hai impostati, poi le impostazioni sport di intervals.icu. Le zone di potenza sono fissate rispetto a un FTP, quindi un'attività conta le zone di potenza solo quando un FTP vale per il suo giorno. Un'attività senza zone né FTP da una fonte non ha tempi nelle zone: Veloq non ripiega su zone sue.

Da dove vengono le zone e le soglie è spiegato in [Soglie e zone](../thresholds-and-zones/).

## Potenza normalizzata per un intervallo

Quando scegli un intervallo sul grafico di un'attività, Veloq dà la potenza normalizzata per quell'intervallo. Prende la media mobile della potenza su {{fact rideScore.rollingSeconds}} secondi, eleva ogni media alla quarta, ne fa la media e poi la radice quarta. Un intervallo più corto della finestra non ne ha. È una cifra per l'intervallo che hai scelto, e non entra in nessun carico.

## Mettersi in pari con una libreria grande

Veloq conta le attività più vecchie {{fact rideScore.pageSize}} alla volta, dalla più recente, così il telefono resta reattivo mentre una libreria grande si mette in pari.
