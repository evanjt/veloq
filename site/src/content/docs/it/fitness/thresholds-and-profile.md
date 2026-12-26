---
title: Soglie e profilo
description: Da dove arrivano FTP, frequenze cardiache e zone, di chi è la cifra che conta e cosa si vede quando nessuno ne ha data una.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Le tue attività vengono valutate rispetto alle tue soglie: la potenza, la frequenza cardiaca o il passo che riusciresti a tenere per circa un'ora. Se sono più o meno giuste, carico, zone e forma significano qualcosa.

Veloq le prende dalle tue fonti. Non le digiti in Veloq. Apri **{{label thresholds.title}}** da Settings, sotto **{{label settings.groupCollects}}**, per vedere ogni valore e da dove arriva. Ci arrivi anche da una card di soglia vuota in Trends, e dalla nota sulle zone di frequenza cardiaca di un'attività che chiede il tuo massimo.

{{walk settings-thresholds}}

Apri **{{label thresholds.changes.title}}** in cima alla pagina per un elenco datato di ogni cambiamento di FTP, frequenza cardiaca di soglia, frequenza cardiaca massima e passo di soglia, raggruppato per sport e dal più recente. Un cambiamento apre l'attività che l'ha portato per prima. Quando alcune attività non sono scaricate, l'elenco avverte che potrebbero mancare cambiamenti precedenti.

La prima attività valutata con un FTP, una frequenza cardiaca di soglia o una frequenza cardiaca massima cambiati lo dice sotto **{{label activity.places.changes.scored.title}}** nella sua scheda **{{label activity.places.title}}**. Dà la cifra e quella precedente, e nient'altro.

## Cosa c'è

- **{{label thresholds.profileHeading}}:** nome, sesso, data di nascita, peso e frequenza cardiaca a riposo.
- **Giorni di fitness e di fatica,** da intervals.icu dove li ha. [Leggere fitness, fatica e forma](../fitness-fatigue-and-form/) spiega a cosa servono.
- **Per ciclismo, corsa e nuoto:** FTP, frequenza cardiaca di soglia, frequenza cardiaca massima e passo di soglia.
- **Limiti delle zone** per potenza, frequenza cardiaca e passo.

Ogni riga mostra il suo valore, con sotto una riga che nomina la fonte, per esempio {{label thresholds.profileSource.intervals}}. Un valore che dà anche un'altra fonte viene elencato accanto al primo.

## Cambiare un valore

Cambialo alla fonte, per esempio intervals.icu o Garmin. Veloq legge la cifra nuova alla sincronizzazione successiva.

## Di chi è la cifra che conta

Per un'attività in un dato giorno, Veloq prende la prima di queste che ha:

1. Una fonte, in quest'ordine: intervals.icu, Garmin, file di attività, il telefono, Health Connect, Apple Health. [Quale cifra vince](../../sources/advanced/which-figure-wins/) spiega come cambiare l'ordine.
2. Per frequenza cardiaca a riposo e peso, il giorno di benessere più recente.

## Quando nessuno ne ha data una

Senza nessuna di queste, la cifra resta vuota. Veloq non stima una soglia dalle tue attività. Una riga senza cifra non mostra né valore né riga della fonte.

Quello che una soglia dà è il tempo nelle zone: il tempo di un'attività in ogni zona viene contato rispetto alle zone ricavate da essa. Il carico non viene da una soglia. È di intervals.icu, quindi un'attività che intervals.icu non ha non mostra carico, non un carico tirato a indovinare.

## Zone

Le zone sono ricavate di default dalle tue soglie: la potenza dal tuo FTP, la frequenza cardiaca dal tuo massimo, il passo dalla tua soglia. I limiti delle zone arrivano dalle impostazioni dello sport in intervals.icu. Dove non ce ne sono, Veloq usa i suoi valori predefiniti. Un'attività che porta già le zone di intervals.icu le tiene.

[Soglie e zone](../advanced/thresholds-and-zones/) dà i limiti predefiniti e l'ordine completo.
