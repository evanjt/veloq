---
title: Qué cifra gana
description: Qué pasa cuando dos fuentes tienen la misma actividad, o el sueño, el peso o la frecuencia cardiaca del mismo día.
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

Una biblioteca guarda cada actividad una sola vez, llegue como llegue, salvo que una fuente nombre una actividad propia. También guarda las cifras de cada día una sola vez, por muchas fuentes que las informen. Esta página dice cómo decide Veloq cuál es cuál, y qué se queda en dos.

## Una actividad, varias fuentes

Una actividad puede llegarte desde intervals.icu, desde una clave de Garmin, desde un archivo y desde una grabación en este teléfono. Antes de guardar una actividad de cualquiera de ellas, Veloq pregunta si la biblioteca ya la tiene.

{{diagram ride-from-several-sources}}

Dos cosas deciden la cuestión más allá de la referencia que una fuente da a su propia actividad:

- Un archivo escrito por un dispositivo lleva el número de serie del dispositivo y la hora en que se creó el archivo. Si una actividad guardada tiene el mismo par, son una sola actividad. Así se encuentran el archivo propio de un ciclocomputador y una copia de él.
- Si no, deciden el inicio y el deporte. Dos inicios cuentan como uno cuando están a menos de {{fact rides.sameStartSeconds}} segundos entre sí. Un archivo que no puede nombrar su deporte coincide con cualquier deporte, pero primero se prueba una coincidencia con un deporte exacto. Para un levantamiento que grabó este teléfono, se prueba después el tiempo en que corrió, como dice la sección siguiente.

Cuando encaja más de una actividad guardada, Veloq no enlaza nada y guarda la actividad como una fila propia.

Una actividad que se une a una fila registra que esta fuente la tiene. Si la fuente deja de servir luego la actividad, el registro se marca como desaparecido y la actividad se queda.

## Levantamientos, emparejados por el tiempo en que corrieron

Un reloj y una grabación del teléfono de una misma sesión de fuerza suelen empezar con minutos de diferencia, porque la segunda se inicia después de la primera. Así que cuando uno de los lados es un levantamiento que grabó este teléfono, Veloq prueba primero la regla del inicio y, cuando esa no encuentra fila, esta: dos levantamientos son un mismo entrenamiento cuando corren a la vez durante al menos la mitad del más corto.

La regla cubre las sesiones de fuerza, y cualquier entrenamiento sin trazado que caiga en la familia de fuerza. No cubre las sesiones de resistencia, porque dos sesiones pueden solaparse sin ser una, así que conservan solo la regla del inicio. Como con la regla del inicio, cuando encaja más de un levantamiento guardado, no se enlaza nada.

Un par que Veloq no encuentra por ti se puede hacer a mano, desde la página del levantamiento. La página de [entrenamientos de fuerza](../../../recording/strength-workouts/) tiene los pasos.

## Qué se queda en dos

Garmin e intervals.icu nombran cada una una actividad una sola vez. Así que cuando una fila ya tiene una actividad de una de ellas, una segunda actividad de la misma fuente es otra actividad, y se queda como una fila propia. Un archivo, una grabación del teléfono y una sesión de salud no nombran una actividad una sola vez, así que dos archivos de una misma actividad comparten una fila.

La subida que hace el propio teléfono de un levantamiento a intervals.icu es la copia de ese levantamiento, no un segundo entrenamiento junto a la copia del reloj. Una grabación del teléfono que el atleta separó de su pareja nunca vuelve a emparejarla Veloq, desde ninguno de los lados, hasta que el atleta la empareja a mano.

## Qué fuente dio qué parte

Una actividad no es una sola cosa. La fila guarda, para cada parte, qué fuente la dio: los puntos guardados, las series de muestras (frecuencia cardiaca, potencia y el resto), las vueltas, las cifras puntuadas, el tiempo en cada zona, las cifras que sirvió intervals.icu y las series de ejercicios. Una parte lleva la fuente que la escribió por última vez. Cuando la misma fuente la vuelve a escribir, no cambia nada.

Una fuente que se une a una fila le añade su propia referencia. Las partes que da se marcan con esa fuente, y una parte que no da conserva la fuente que la dio.

## Un día, varias fuentes

Un día de bienestar puede contener cifras de intervals.icu, de Garmin, de Health Connect, de Apple Health y de archivos importados. El día muestra cada **grupo** de cifras de una sola fuente:

| Grupo | Se prueba en este orden |
|---|---|
| Fitness, fatiga, ritmo de subida y eFTP | Solo {{label sources.kind.intervals}}, en blanco sin ella |
| VFC, frecuencia cardiaca en reposo, sueño, pasos, VO2 máx., peso, grasa corporal | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Dolor muscular, fatiga, estrés, ánimo, motivación | Solo {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Los archivos importados van los últimos porque nada los refresca. Una exportación de cuenta trae tus días antiguos, desde sus resúmenes y desde los propios archivos de sueño, VFC, monitorización y peso del reloj, y cualquier fuente en vivo sigue mandando en un día que tienen las dos.

La primera fuente de la lista que tiene algún valor del grupo da el grupo entero. Así que una duración de sueño y una puntuación de sueño nunca vienen de fuentes distintas, y una VFC conserva el método de la fila de la que vino.

## Cambiar el orden

Con dos o más fuentes conectadas, la página de la cuenta las lista y muestra **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

El orden que fijas se aplica a cada grupo que sirve ese conector. Un conector que dejas fuera de la lista sigue a los listados en el orden por defecto. Fijar **{{label sources.wellnessOrder.useFrom}}** en un conector va más lejos para las cifras medidas: la VFC, la frecuencia cardiaca en reposo, el sueño, los pasos, el VO2 máx., el peso y la grasa corporal vienen entonces solo de las filas de ese conector, y no muestran ningún valor en un día que no tiene. El fitness, la fatiga, el ritmo de subida, el eFTP y las puntuaciones de cómo te sentiste no cambian. Las cifras que tienen las otras fuentes se ocultan, no se borran.

Cambiar el orden actualiza todos los días de bienestar, y la app lo dice mientras lo hace.
