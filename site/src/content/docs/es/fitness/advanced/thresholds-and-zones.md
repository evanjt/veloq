---
title: Umbrales y zonas
description: Con qué FTP, frecuencias cardiacas y ritmos juzga Veloq una actividad, de dónde sale cada uno y dónde están los límites de las zonas.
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

Veloq juzga una actividad contra umbrales: tu FTP para la potencia, tu frecuencia cardiaca umbral y tu frecuencia cardiaca máxima para la frecuencia cardiaca, tu ritmo umbral para el ritmo. Esta página dice qué cifra toma y cómo se cortan las zonas a partir de ella.

Las cifras vienen de tus fuentes. Las ves en {{label settings.groupCollects}} de Ajustes, en **{{label thresholds.title}}**. La pantalla es de solo lectura. Para cambiar un valor, cámbialo en su fuente.

{{walk settings-thresholds}}

## Qué cifra se usa

Una cifra se lee para el día de la actividad, no para hoy. Para una actividad y una cifra, Veloq toma la primera de estas que tenga una:

1. Las fuentes de la biblioteca, en orden. El orden por defecto es intervals.icu, Garmin, archivos importados, el teléfono, Health Connect y Apple Health. Si fijas un orden de conectores de bienestar, [va primero](../../../sources/advanced/which-figure-wins/).
2. El día de bienestar más reciente, para la frecuencia cardiaca en reposo y el peso.

intervals.icu fecha tu FTP, tu frecuencia cardiaca umbral y tu frecuencia cardiaca máxima según las actividades que puntuó. Para un día entre dos de ellas, da la cifra de la más reciente en ese día o antes. Desde la más reciente en adelante, da sus ajustes de deporte. Para un día anterior a la primera, responde primero la cifra que otra fuente dio hasta ese día, así que una actividad antigua de Garmin o de un archivo se juzga con el FTP con el que se hizo, no con el de hoy.

Cuando ninguna de ellas tiene una, la cifra queda en blanco. Veloq no estima un umbral a partir de tus actividades, así que una cifra que ninguna fuente da nunca se rellena.

Las zonas de frecuencia cardiaca de una actividad sin máximo de ninguna parte suponen {{fact thresholds.assumedMaxHr}} ppm, y la tarjeta lo dice.

### Dónde se muestra cada valor

Cada fila de la pantalla da el valor y la fuente que respondió. Cuando más de una fuente da un valor, las otras se listan junto a la primera. Una cifra que ninguna fuente da no muestra ningún valor.

## Las zonas

Los límites de las zonas vienen de los ajustes de deporte de intervals.icu, y donde no hay ninguno, de estos valores por defecto.

| Zonas              | Límites superiores              | Como proporción de      |
| ------------------ | ------------------------------- | ----------------------- |
| Potencia           | {{fact zones.power}}, luego abierta | FTP                 |
| Frecuencia cardiaca | {{fact zones.heartRate}}       | Frecuencia cardiaca máxima |
| Ritmo              | {{fact zones.pace}}, luego abierta | Velocidad umbral     |
