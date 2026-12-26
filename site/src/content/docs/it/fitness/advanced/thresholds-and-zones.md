---
title: Soglie e zone
description: Con quali FTP, frequenze cardiache e passi Veloq giudica un'attività, da dove viene ciascuno e dove stanno i limiti delle zone.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq giudica un'attività rispetto a delle soglie: la tua FTP per la potenza, la tua frequenza cardiaca di soglia e massima per la frequenza cardiaca, il tuo passo soglia per il passo. Questa pagina dice quale cifra prende e come si ricavano le zone.

Le cifre vengono dalle tue fonti. Le vedi sotto {{label settings.groupCollects}} in Impostazioni, su **{{label thresholds.title}}**. La schermata è di sola lettura. Per cambiare un valore, cambialo alla sua fonte.

{{walk settings-thresholds}}

## Quale cifra si usa

Una cifra si legge per il giorno dell'attività, non per oggi. Per una attività e una cifra, Veloq prende la prima di queste che ne ha una:

1. Le fonti della libreria, in ordine. L'ordine predefinito è intervals.icu, Garmin, file importati, il telefono, Health Connect e Apple Health. Se imposti un ordine dei connettori benessere, [viene per primo](../../../sources/advanced/which-figure-wins/).
2. Il giorno di benessere più recente, per la frequenza cardiaca a riposo e il peso.

intervals.icu data la tua FTP, la frequenza cardiaca di soglia e quella massima in base alle attività che ha valutato. Per un giorno tra due di esse, dà la cifra di quella più recente a quella data o prima. Dalla sua più recente in poi, dà le sue impostazioni sport. Per un giorno prima della prima, risponde per prima la cifra che un'altra fonte aveva dato entro quel giorno, così un'attività più vecchia da Garmin o da un file viene giudicata rispetto all'FTP con cui è stata fatta, non a quella di oggi.

Quando nessuna di queste ne ha una, la cifra resta vuota. Veloq non stima una soglia dalle tue attività, quindi una cifra che nessuna fonte dà non viene mai riempita.

Le zone di frequenza cardiaca di un'attività senza massima da nessuna parte assumono {{fact thresholds.assumedMaxHr}} bpm, e la scheda lo dice.

### Dove compare ogni valore

Ogni riga della schermata dà il valore e la fonte che ha risposto. Quando più di una fonte dà un valore, le altre sono elencate accanto alla prima. Una cifra che nessuna fonte dà non mostra nessun valore.

## Le zone

I limiti delle zone vengono dalle impostazioni sport in intervals.icu, e dove non ce ne sono, da questi valori predefiniti.

| Zone       | Limiti superiori                | Come quota di      |
| ---------- | ------------------------------- | ------------------ |
| Potenza    | {{fact zones.power}}, poi aperta | FTP               |
| Frequenza cardiaca | {{fact zones.heartRate}} | Frequenza cardiaca massima |
| Passo      | {{fact zones.pace}}, poi aperta | Velocità di soglia |
