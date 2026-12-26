---
title: Descanso y discos
description: Cómo se elige y se cuenta un descanso en un entrenamiento de fuerza en vivo, cómo se detecta un entrenamiento olvidado y cómo elige Veloq los discos para un peso.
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

Esta página trata de los números detrás de dos cosas de un entrenamiento de fuerza en vivo: el descanso entre series y los discos de la barra.

## Descanso

### Fijar uno

Un descanso está **desactivado** hasta que lo fijas. Para un ejercicio, o un grupo de ejercicios, el menú ofrece {{fact recording.restPresetsSeconds}} segundos, donde 0 es desactivado. Un valor guardado que no está en la lista se añade a ella. Mientras corre un descanso puedes cambiarlo en pasos de 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Un descanso por defecto vive en **{{label recording.settings}}**, **{{label strength.equipment.group}}**, y se da a cada ejercicio al añadirlo.

### Descanso leído de un entrenamiento antiguo

Cuando empiezas a partir de una sesión anterior, Veloq calcula el descanso que tomaste a partir de los huecos que ve entre tus series. Toma la **mediana**, la redondea a un paso de {{fact recording.inferredRestStepSeconds}} s, y la mantiene entre {{fact recording.inferredRestSeconds.min}} y {{fact recording.inferredRestSeconds.max}} s. Sin ningún hueco que leer, deja el descanso sin fijar.

Dos ejercicios hechos por turnos, con una mediana de descanso entre ellos de menos de {{fact recording.supersetRestSeconds}} s, vuelven como una **superserie** y no como dos ejercicios separados.

### Ejercicios agrupados

Los ejercicios de una superserie o un circuito se alternan serie a serie. El descanso espera al final de la ronda, no entre los ejercicios dentro de ella.

### Un entrenamiento que olvidaste

Si pasan {{fact recording.forgottenHours}} horas desde lo último entre el inicio, la última serie marcada y el inicio de un descanso, Veloq detiene el entrenamiento en ese último momento, para que un entrenamiento que se quedó en marcha no grabe un día entero. Se guarda solo {{fact recording.assumedSaveHours}} horas después de ese momento, nunca mientras su resumen está en pantalla.

### La alerta de descanso

El fin de un descanso es una notificación programada corriente titulada **{{label strength.nowBar.restOver}}**, con el sonido predeterminado del sistema. Mientras la app está viva, un temporizador presenta él mismo la alerta en lugar de la programada. Necesita que las notificaciones estén permitidas. La alerta se va cuando empieza la serie siguiente, y cuando el ejercicio termina, se guarda o se descarta.

El sistema decide el momento exacto en que entrega una notificación programada, y Android puede entregar alguna tarde. Veloq lo ha medido solo en un emulador, no en un teléfono, así que trata la alerta como un aviso y no como un cronómetro.

## Discos

Listas lo que tienes en **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: tus **{{label strength.equipment.bars}}**, tus **{{label strength.equipment.plates}}** y tus **{{label strength.equipment.fixed}}**. La vista de enfoque dibuja entonces los discos de cada lado de la barra.

### Pasos

Un toque en un peso lo mueve un paso: 2 kg para mancuernas y pesas rusas, 2,5 kg para todo lo demás, o 5 lb si usas libras. Una repetición avanza de 1 en 1, y una sujeción de 5 segundos en 5 segundos. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Cómo se forma un peso

Veloq elige, en este orden:

{{diagram plates-are-chosen}}

1. **Una pieza fija.** Si tienes una mancuerna o una pesa rusa que es ese peso, se usa sin discos. Un ejercicio de mancuernas a dos manos necesita dos, y uno a una mano o con pesa rusa necesita una.
2. **Una barra del tipo propio del ejercicio.** Un ejercicio de barra toma primero tu barra olímpica, la más ligera primero, y tu barra EZ solo cuando ninguna barra olímpica puede formar el peso. Un ejercicio que lleva el nombre de la barra EZ hace lo contrario. Un ejercicio de mancuernas toma un mango de mancuerna. La vista de enfoque nombra la barra y su peso.
3. **Los menos discos.** De las formas de hacer el mismo peso en una barra, toma la de menos discos, y entre esas la que lleva los discos más pesados más cerca de la barra.

Los discos se cuentan para cada lado que se carga a la vez. Dos mancuernas tienen dos mangos y cuatro lados, así que un disco del que tienes cuatro es uno por lado, y un par de discos es uno por lado de una sola barra.

Un peso se compara en microgramos enteros, con una tolerancia de {{fact recording.plateToleranceGrams}} g. Es lo bastante amplia para que un peso escrito en libras y convertido caiga en los discos que lo forman, y lo bastante estrecha para que ningún disco real se confunda con otro.

### Un peso que no se puede formar

Si la configuración no puede formar el peso, Veloq no lo redondea. La vista de enfoque lo dice y nombra el peso más cercano por debajo y el más cercano por encima que tus discos pueden formar, o el que existe si solo hay un lado.

En **{{label strength.equipment.title}}** también puedes **{{label strength.equipment.share}}** tu configuración, **{{label strength.equipment.import}}** una, y **{{label strength.equipment.clear}}**. Una importación reemplaza la configuración que tienes.
