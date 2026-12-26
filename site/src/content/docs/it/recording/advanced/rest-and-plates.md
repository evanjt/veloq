---
title: Recupero e dischi
description: Come si sceglie e si conta il recupero in un allenamento di forza in diretta, come si capisce che ne hai dimenticato uno e come Veloq sceglie i dischi per un peso.
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Questa pagina riguarda i numeri dietro due cose di un allenamento di forza in diretta: il recupero tra le serie e i dischi sul bilanciere.

## Recupero

### Impostarlo

Il recupero è **spento** finché non lo imposti. Per un esercizio, o per un gruppo di esercizi, il menu offre {{fact recording.restPresetsSeconds}} secondi, dove 0 vuol dire spento. Un valore memorizzato che non è in elenco viene aggiunto. Mentre un recupero è in corso puoi cambiarlo a passi di 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Un recupero predefinito si trova sotto **{{label recording.settings}}**, **{{label strength.equipment.group}}**, e viene assegnato a ogni esercizio man mano che lo aggiungi.

### Recupero letto da un vecchio allenamento

Quando parti da una sessione precedente, Veloq ricava il recupero che hai preso dalle pause che riesce a vedere tra le tue serie. Prende la **mediana**, la arrotonda a un passo di {{fact recording.inferredRestStepSeconds}} s e la tiene tra {{fact recording.inferredRestSeconds.min}} e {{fact recording.inferredRestSeconds.max}} s. Se non c'è nessuna pausa da leggere, lascia il recupero non impostato.

Due esercizi fatti a turno, con un recupero mediano tra loro sotto {{fact recording.supersetRestSeconds}} s, tornano come **superserie** invece che come due esercizi separati.

### Esercizi in gruppo

Gli esercizi di una superserie o di un circuito si alternano serie per serie. Il recupero aspetta la fine del giro, non sta tra gli esercizi al suo interno.

### Un allenamento dimenticato

Se passano {{fact recording.forgottenHours}} ore dall'ultimo tra l'inizio, l'ultima serie spuntata e l'inizio di un recupero, Veloq ferma l'allenamento in quell'ultimo momento, così un allenamento lasciato acceso non registra un'intera giornata. Si salva da solo {{fact recording.assumedSaveHours}} ore dopo quel momento, mai mentre il suo riepilogo è sullo schermo.

### L'avviso di fine recupero

La fine di un recupero è una normale notifica programmata con titolo **{{label strength.nowBar.restOver}}**, con il suono predefinito del sistema. Finché l'app è attiva, è un timer a mostrare l'avviso al posto di quella programmata. Servono le notifiche consentite. L'avviso sparisce quando inizia la serie successiva e quando l'esercizio è finito, salvato o scartato.

Il sistema decide il momento esatto in cui consegna una notifica programmata, e Android può consegnarla in ritardo. Veloq l'ha misurato solo su un emulatore, non su un telefono, quindi considera l'avviso un promemoria e non un cronometro.

## Dischi

Elenchi ciò che possiedi sotto **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: i tuoi **{{label strength.equipment.bars}}**, i tuoi **{{label strength.equipment.plates}}** e i tuoi **{{label strength.equipment.fixed}}**. La vista a fuoco disegna poi i dischi per ogni lato del bilanciere.

### Passi

Un tocco su un peso lo sposta di un passo: 2 kg per manubri e kettlebell, 2,5 kg per tutto il resto, o 5 lb se usi le libbre. Una ripetizione cambia di 1, e una tenuta di 5 secondi. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Come si compone un peso

Veloq sceglie in quest'ordine:

{{diagram plates-are-chosen}}

1. **Un attrezzo fisso.** Se possiedi un manubrio o una kettlebell che pesa quanto serve, si usa senza dischi. Un esercizio con manubrio a due mani ne vuole due, uno a una mano o con kettlebell ne vuole uno.
2. **Un bilanciere del tipo dell'esercizio.** Un esercizio con bilanciere prende prima il tuo bilanciere, il più leggero per primo, e la tua barra EZ solo se nessun bilanciere riesce a fare il peso. Un esercizio chiamato per la barra EZ fa il contrario. Un esercizio con manubri prende un'impugnatura da manubrio. La vista a fuoco nomina la barra e il suo peso.
3. **Il minor numero di dischi.** Tra i modi di fare lo stesso peso su una barra, prende quello con meno dischi, e tra questi quello con i dischi più pesanti vicino alla barra.

I dischi si contano per ogni lato caricato in contemporanea. Due manubri hanno due impugnature e quattro lati, quindi un disco di cui ne hai quattro è uno per lato, e una coppia di dischi è uno per lato di un solo bilanciere.

Un peso viene confrontato in microgrammi interi, con una tolleranza di {{fact recording.plateToleranceGrams}} g. È abbastanza larga perché un peso scritto in libbre e convertito cada sui dischi che lo compongono, e abbastanza stretta perché nessun disco vero venga scambiato per un altro.

### Un peso che non si può fare

Se la tua attrezzatura non riesce a fare il peso, Veloq non lo arrotonda. La vista a fuoco lo dice e nomina il peso più vicino sotto e quello più vicino sopra che i tuoi dischi possono fare, o l'unico che esiste se c'è un solo lato.

Sotto **{{label strength.equipment.title}}** puoi anche **{{label strength.equipment.share}}** la tua attrezzatura, **{{label strength.equipment.import}}** quella di qualcun altro e **{{label strength.equipment.clear}}**. Un'importazione sostituisce l'attrezzatura che hai.
