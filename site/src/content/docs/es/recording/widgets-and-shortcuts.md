---
title: Widgets y accesos directos
description: Los widgets de la pantalla de inicio, qué tan frescos están y las formas de abrir Veloq listo para grabar desde fuera de la app.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq tiene cinco widgets para la pantalla de inicio y varias formas de abrir la app lista para grabar. Todo ocurre en el teléfono, sin enviar nada a un servidor.

## Los widgets

- **Summary**: una cifra principal, cómo cambió en los días del gráfico, y un gráfico solo de la cifra principal con sus dos límites impresos. Los tamaños más grandes añaden la forma, tus cifras de apoyo y un botón de grabar. Mira más abajo.
- **Latest activity**: la última actividad, cómo salió en su ruta y los récords que haya.
- **Insights**: tus mejores observaciones, y tú eliges de qué tipos.
- **Strength**: un diagrama del cuerpo de los últimos treinta días.
- **Plan**: lo que está planificado hoy, y en un widget mediano también los dos días siguientes. Mira más abajo.

En Android todos los widgets se pueden redimensionar, y Summary e Insights tienen una pantalla de ajustes donde eliges hasta cuatro cifras de apoyo. La pantalla de ajustes de Summary también tiene la opción de la línea de fatiga. En un iPhone los widgets van solo en la pantalla de inicio, no en la de bloqueo. Elegir las cifras, o los tipos de observación, requiere iOS 17, y un iPhone más antiguo muestra un conjunto fijo.

### Qué muestra Summary

Todos los tamaños se leen en el mismo orden: el nombre, un número grande, su cambio en palabras y luego el gráfico.

- **Pequeño**: la cifra principal y su cambio, como "+6" sobre "30 days", y luego un gráfico de la cifra principal. Donde la caja es lo bastante ancha, la forma y su zona van junto a la cifra principal.
- **Mediano**: la cifra principal, su cambio y su gráfico a la izquierda. A la derecha van el número de la fatiga, la forma con su zona y tus cifras de apoyo. Las cajas bajas y el texto grande quitan primero las últimas cifras.
- **Grande**: lo mismo, con seis semanas de forma sobre sus zonas. Desde 300 dp de alto, la fatiga también tiene un gráfico bajo la cifra principal.

El cambio cubre los días que muestra el gráfico, y el pie dice cuántos son. Con menos historial dice el número real de días.

El gráfico dibuja solo la cifra principal. La línea de fatiga está apagada por defecto, así que ya no comparte el gráfico. Para encenderla, usa **Show fatigue line** en los ajustes de la tarjeta de resumen en la app, o la opción de la pantalla de ajustes del propio widget en Android y de su pantalla de edición en iPhone. Entonces la fatiga tiene su propio gráfico, con su nombre, número y límites. En un widget pequeño o mediano le quita espacio a las últimas cifras de apoyo. Cuando la caja es demasiado pequeña para ambos, la fatiga se queda como número.

Sin una fuente de forma física, el widget empieza con el tiempo de la semana, luego las actividades y el peso de la semana, y no dibuja gráfico. La elección de cifra principal en la pantalla de ajustes del propio widget lista la semana junto a la forma física, la forma y el HRV, y un widget fijado en una de ellas la conserva.

La escala del gráfico no empieza en cero. Va del valor más bajo al más alto de los días mostrados, redondeado hacia afuera, y nunca es más estrecha que 10 puntos. Ambos límites están impresos y no hay relleno bajo la línea. Por eso un mes estable puede verse empinado, así que lee los límites y el cambio en palabras. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Los widgets se actualizan después de cada sincronización. Android también los actualiza cada seis horas cuando tiene red y batería de sobra, y donde hayas activado la revisión de Garmin en segundo plano, esa corre primero en la misma pasada. Un iPhone los recarga más o menos cada cuatro horas, pero iOS decide cuándo. Pasado un día sin actualizarse, la línea de antigüedad se pone ámbar en ambos. Sin sesión iniciada o en la demo, un widget muestra cifras de ejemplo marcadas como demo.

### Qué muestra Plan

Plan es tu semana en la pantalla de inicio, sin desplazarte. El pequeño muestra la primera entrada de hoy, con un conteo de cualquier otra cosa planificada ese día. El mediano muestra hoy, mañana y pasado mañana, una fila cada uno. Un día sin nada lo dice, y las filas conservan su lugar en ambos casos.

El widget guarda en el teléfono la semana que viene y elige hoy por la fecha del propio teléfono, así que pasa de día a medianoche sin abrir Veloq. Toca una fila y Plan se abre en ese día.

Se muestran las carreras, las sesiones y tu propio tiempo libre. Las notas no aparecen, ni tampoco una marca de enfermedad o lesión que envió una fuente conectada, pues cualquiera puede echar un vistazo a una pantalla de inicio. Sin nada planificado en la semana que viene, o cuando Veloq aún no ha escrito el plan, el widget te pide que abras Veloq. Cerrar sesión o borrar la biblioteca lo vacía.

## Empezar a grabar desde fuera

Todos estos abren Veloq en la pantalla de grabación con el deporte elegido. Tú todavía tocas empezar. Es a propósito, para que un toque en el bolsillo no grabe nada.

| | Android | iPhone |
|---|---|---|
| Mantener pulsado el icono de la app | Tres deportes recientes | Tres deportes recientes |
| Mosaico de Ajustes rápidos | Sí | No |
| Centro de control, pantalla de bloqueo, botón de acción | No | iOS 18 y posteriores |
| Siri, Spotlight, Accesos directos | No | "Start an activity on Veloq", o un deporte reciente |
| Botón del widget | Summary, mediano y más grande | Summary, mediano y grande |

## Fuera de la app mientras grabas

Una grabación en Android tiene una notificación con el cronómetro, la distancia, la velocidad media y el trazado de la ruta, y botones para pausa, vuelta y terminar. Un iPhone tiene una Live Activity y la Dynamic Island con el cronómetro, la distancia, la velocidad y el trazado, y un botón de pausa en iOS 17 y posteriores. Un iPad no tiene Live Activities. [Notificaciones](../notifications/) lista qué más publica Veloq.
