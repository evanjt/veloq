---
title: Cómo se cuenta el tiempo en zonas
description: Cómo cuenta Veloq en el teléfono el tiempo en cada zona de una actividad que intervals.icu no tiene, y por qué no calcula ninguna carga.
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

Cuando intervals.icu tiene una actividad, su carga, su intensidad y sus tiempos en zonas son de intervals.icu, y Veloq los muestra tal como están. Para cualquier otra actividad (un archivo que importaste, una grabación del teléfono, una actividad de una clave de Garmin) Veloq no calcula carga, intensidad, potencia normalizada, eficiencia ni desacoplamiento, y no muestra ninguna cifra antes que un cero. Cuenta una sola cosa por su cuenta: el tiempo pasado en cada zona. Esta página da la aritmética.

## Los segundos

Un dispositivo de grabación puede registrar una lectura cada segundo o cada pocos. Veloq reparte cada lectura entre los segundos hasta la siguiente, así que un dispositivo que registra cada pocos segundos igualmente los cuenta todos. Un hueco de más de {{fact rideScore.holdSeconds}} segundos es una parada del dispositivo, y nada de él cuenta como movimiento.

## Tiempo en zonas

Cada segundo de potencia va a una zona, hasta {{fact rideScore.zoneSlots}} de ellas, y cada segundo de frecuencia cardiaca a una zona de frecuencia cardiaca. Los límites son los tuyos donde los fijaste, y luego los ajustes de deporte de intervals.icu. Las zonas de potencia se fijan respecto a un FTP, así que una actividad cuenta zonas de potencia solo cuando hay un FTP vigente en su día. Una actividad sin zonas ni FTP de una fuente no tiene tiempos en zonas: Veloq no recurre a zonas propias.

De dónde salen las zonas y los umbrales está en [Umbrales y zonas](../thresholds-and-zones/).

## Potencia normalizada de un rango

Cuando eliges un rango en el gráfico de una actividad, Veloq da la potencia normalizada de ese rango. Toma la media móvil de la potencia sobre {{fact rideScore.rollingSeconds}} segundos, eleva cada media a la cuarta potencia, hace el promedio de esas y luego la raíz cuarta. Un rango más corto que la ventana no tiene ninguna. Es una cifra del rango que elegiste, y no entra en ninguna carga.

## Poner al día una biblioteca grande

Veloq cuenta las actividades antiguas en tandas de {{fact rideScore.pageSize}}, las más recientes primero, para que el teléfono siga respondiendo mientras una biblioteca grande se pone al día.
