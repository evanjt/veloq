---
title: Quale cifra vince
description: Cosa succede quando due fonti hanno la stessa attività, o il sonno, il peso o la frequenza cardiaca dello stesso giorno.
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Una libreria tiene ogni attività una volta sola, comunque arrivi, a meno che una fonte non ne nomini una a sé. Tiene anche le cifre di ogni giorno una volta sola, per quante fonti le riportino. Questa pagina spiega come Veloq decide quale è quale, e cosa resta doppio.

## Un'attività, più fonti

Un'attività può arrivarti da intervals.icu, da una chiave Garmin, da un file e da una registrazione fatta su questo telefono. Prima di salvare un'attività che viene da una di queste, Veloq si chiede se la libreria la ha già.

{{diagram ride-from-several-sources}}

Oltre al riferimento che una fonte dà alla propria attività, la questione la risolvono due cose:

- Un file scritto da un dispositivo porta il numero di serie del dispositivo e il momento in cui il file è stato creato. Se un'attività salvata ha la stessa coppia, sono la stessa attività. È così che si incontrano il file di un ciclocomputer e una sua copia.
- Altrimenti decidono l'inizio e lo sport. Due inizi contano come uno quando distano meno di {{fact rides.sameStartSeconds}} secondi. Un file che non sa dire il suo sport corrisponde a qualunque sport, ma prima si prova la corrispondenza con uno sport preciso. Per un sollevamento registrato da questo telefono si prova poi il tempo in cui si è svolto, come spiega la sezione successiva.

Quando più di un'attività salvata combacia, Veloq non collega nulla e salva l'attività come riga a sé.

Un'attività che si unisce a una riga registra che questa fonte la possiede. Se la fonte smette poi di fornire l'attività, il registro viene segnato come scomparso e l'attività resta.

## Sollevamenti, abbinati dal tempo in cui sono durati

Un orologio e una registrazione sul telefono della stessa sessione di forza spesso partono a distanza di minuti, perché la seconda viene avviata dopo la prima. Quindi, quando un lato è un sollevamento registrato da questo telefono, Veloq prova prima la regola dell'inizio e, se non trova nessuna riga, quest'altra: due sollevamenti sono lo stesso allenamento quando si svolgono in contemporanea per almeno metà del più breve.

La regola vale per le sessioni di forza e per ogni allenamento senza tracciato che rientra nella famiglia della forza. Non vale per le sessioni di resistenza, perché due sessioni possono sovrapporsi senza essere una sola, quindi per loro resta la sola regola dell'inizio. Come per la regola dell'inizio, quando più di un sollevamento salvato combacia, non viene collegato nulla.

Un abbinamento che Veloq non trova da sé si può fare a mano, dalla pagina del sollevamento. I passaggi sono nella pagina sugli [allenamenti di forza](../../../recording/strength-workouts/).

## Cosa resta doppio

Garmin e intervals.icu nominano ciascuno un'attività una volta sola. Quindi, quando una riga ha già un'attività da una di loro, una seconda attività della stessa fonte è un'altra attività, e resta una riga a sé. Un file, una registrazione sul telefono e una sessione di salute non nominano un'attività una volta sola, quindi due file della stessa attività condividono una riga.

Il caricamento su intervals.icu di un sollevamento fatto dal telefono è la copia di quel sollevamento, non un secondo allenamento accanto alla copia dell'orologio. Una registrazione sul telefono che l'atleta ha separato dal suo abbinamento non viene più abbinata da Veloq, da nessuna delle due parti, finché l'atleta non la abbina a mano.

## Quale fonte ha dato quale parte

Un'attività non è una cosa sola. Per ogni parte la riga tiene traccia di quale fonte l'ha data: i punti salvati, le serie di campioni (frequenza cardiaca, potenza e il resto), i giri, le cifre calcolate, il tempo in ogni zona, le cifre servite da intervals.icu e le serie di esercizi. Una parte porta la fonte che l'ha scritta per ultima. Quando la stessa fonte la scrive di nuovo, non cambia nulla.

Una fonte che si unisce a una riga vi aggiunge il proprio riferimento. Le parti che dà vengono marcate con quella fonte, e una parte che non dà tiene la fonte che l'aveva data.

## Un giorno, più fonti

Un giorno di benessere può contenere cifre da intervals.icu, da Garmin, da Health Connect, da Apple Health e da file importati. Il giorno mostra ogni **gruppo** di cifre da una sola fonte:

| Gruppo | Provate in quest'ordine |
|---|---|
| Fitness, fatica, ramp rate ed eFTP | Solo {{label sources.kind.intervals}}, vuoto senza |
| HRV, frequenza cardiaca a riposo, sonno, passi, VO2 max, peso, grasso corporeo | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Dolori muscolari, fatica, stress, umore, motivazione | Solo {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

I file importati vengono per ultimi perché nulla li aggiorna. Un'esportazione dell'account porta con sé i tuoi giorni passati, dai suoi riepiloghi e dai file di sonno, HRV, monitoraggio e peso dell'orologio, e qualunque fonte attiva comanda comunque su un giorno che entrambe hanno.

La prima fonte dell'elenco che ha un qualunque valore del gruppo dà l'intero gruppo. Una durata del sonno e un punteggio del sonno non vengono quindi mai da fonti diverse, e un HRV tiene il metodo della riga da cui è arrivato.

## Cambiare l'ordine

Con due o più fonti collegate la pagina dell'account le elenca e mostra **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

L'ordine che imposti vale per ogni gruppo che quel connettore serve. Un connettore che lasci fuori dall'elenco segue quelli elencati, nell'ordine di default. Impostare **{{label sources.wellnessOrder.useFrom}}** su un solo connettore va più in là per le cifre misurate: HRV, frequenza cardiaca a riposo, sonno, passi, VO2 max, peso e grasso corporeo arrivano allora solo dalle righe di quel connettore, e non mostrano nessun valore in un giorno in cui non le ha. Fitness, fatica, ramp rate, eFTP e i punteggi di come ti sei sentito non cambiano. Le cifre che hanno le altre fonti vengono nascoste, non eliminate.

Cambiare l'ordine aggiorna ogni giorno di benessere, e l'app lo dice mentre lo fa.
