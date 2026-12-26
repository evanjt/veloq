---
title: Grabar
description: Cómo graba Veloq una actividad en el teléfono, qué hace cuando algo sale mal y qué envía fuera de la app.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq graba actividades en el propio teléfono: un recorrido GPS al aire libre, sensores bajo techo, un registro serie por serie en un entrenamiento de fuerza. Nada necesita una cuenta nuestra, y una grabación va solo adonde tú la envíes.

## Empieza aquí

- [Tu primera actividad](your-first-activity/): empezar, moverte, parar, guardar.
- [Sensores](sensors/): vincular una banda, un medidor de potencia o un sensor de cadencia.
- [Entrenamientos planificados y rutas](planned-workouts/): empezar desde tu calendario y seguir una ruta guardada.
- [Entrenamientos de fuerza](strength-workouts/): series, descanso, barras y discos.
- [El reloj Garmin](garmin-watch/): la pantalla de Veloq en un reloj, el plan que guarda y seguir un entrenamiento.
- [Widgets y accesos directos](widgets-and-shortcuts/): widgets de la pantalla de inicio y formas de entrar con un toque.
- [Notificaciones](notifications/): qué publica Veloq y qué necesita para hacerlo.

## El detalle

Para cuando quieras ver el funcionamiento por dentro.

- [GPS y autopausa](advanced/gps-and-auto-pause/)
- [Reanudar una grabación](advanced/resuming-a-recording/)
- [Descanso y discos](advanced/rest-and-plates/)
- [Notificaciones y qué envían](advanced/notification-payloads/)
- [Límites](advanced/limits/)
