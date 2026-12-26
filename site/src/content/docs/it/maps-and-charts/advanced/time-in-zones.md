---
title: Tempo nelle zone
description: Da dove arrivano le zone di frequenza cardiaca e di potenza di un'attività, e come si conta il tempo in ciascuna.
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

La scheda dei grafici di un'attività ha **{{label activity.timeInHRZones}}** e **{{label activity.timeInPowerZones}}**: per ogni zona, l'intervallo che copre e il tempo e la quota passati al suo interno. Questa pagina dice da dove arrivano quegli intervalli e quei tempi.

{{walk activity-zones}}

## Zone di frequenza cardiaca

Ogni zona è un intervallo di battiti al minuto, scritto col suo limite superiore. I limiti vengono dal primo di questi che ne ha:

1. le zone dell'attività stessa, come è stata memorizzata;
2. le zone dello sport nelle tue impostazioni sport;
3. un valore predefinito: le zone arrivano a 0,6, 0,7, 0,8, 0,9 e 1,0 della FC max.

Un limite appartiene alla zona che chiude, quindi una lettura esattamente sul limite sta nella zona inferiore. Una lettura sopra il limite più alto sta nella zona più alta. Una lettura che non è un numero positivo non sta in nessuna.

### Quale FC max

Le zone predefinite hanno bisogno di una FC max, e la scheda dice quale ha usato. Veloq prende la prima che ha, in quest'ordine:

1. il limite più alto delle zone dell'attività stessa;
2. una cifra da un file o da un connettore;
3. la FC max nelle tue impostazioni sport per quello sport;
4. un valore di ripiego di {{fact zones.defaultMaxHr}} bpm.

L'intestazione dice **{{label activity.zoneMaxFromActivity}}** o **{{label activity.zoneMaxFromSettings}}** per la prima e la terza. Quando è stato usato il ripiego, la scheda lo dice, "{{label activity.zoneMaxDefault}}", e rimanda alle impostazioni delle soglie, perché {{label activity.zoneMaxDefaultHint}}.

### Il tempo in ogni zona

Se l'attività porta il suo tempo in ogni zona, e quei tempi sommati danno qualcosa, sono quelli che la scheda mostra. Altrimenti Veloq ordina il flusso di frequenza cardiaca nelle fasce, e ogni lettura vale per il tempo in cui è stata mantenuta. Le quote sono numeri interi che sommati danno il totale.

## Zone di potenza

Le zone di potenza sono percentuali dell'FTP dell'attività. I limiti superiori delle zone sono memorizzati come percentuali dell'FTP, e la zona dopo l'ultimo limite non ha tetto. I tempi sono quelli dell'attività stessa, uno per zona. Un'attività senza FTP non ha fasce di potenza, perché non c'è niente di cui prendere le percentuali.
