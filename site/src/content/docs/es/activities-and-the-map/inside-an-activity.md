---
title: Dentro de una actividad
description: El mapa detrás de la hoja, las pestañas, las tarjetas de datos y de dónde sale cada cifra.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Toca una tarjeta del feed y se abre la actividad.

{{walk tab-feed}}

## El mapa y la hoja

El recorrido está en el mapa y encima hay una hoja. La hoja descansa en tres alturas, **{{label maps.sheetStop.peek}}**, media y completa, así que puedes leer los números y seguir viendo dónde estuviste. Arrástrala de una a otra. Una actividad sin recorrido, una sesión de gimnasio o una salida en rodillo, es una sola página sencilla.

{{walk activity-sheet}}

En una tableta, o en una ventana lo bastante ancha, la hoja va junto al mapa en vez de encima.

Los tres puntos de la cabecera contienen las acciones de la actividad. **{{label layout.editTitle}}** abre el editor de los gráficos, las tarjetas de datos y las zonas, una vez que los gráficos tienen bloques que ordenar. Consulta [hacer tuyas las pantallas](../making-the-screens-yours/).

## Los botones del mapa

**{{label maps.layers}}** reúne lo que dibuja el mapa:

- el estilo del mapa, claro, oscuro o satélite;
- el terreno 3D;
- **{{label maps.colorByGradient}}**, cuando la actividad tiene altitud. Colorea el recorrido por escalones: llano hasta el 2 por ciento, luego de 2 a 5, de 5 a 10 y más de 10, con tonos fríos para la bajada y cálidos para la subida; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- el **mapa de calor**, las **secciones** y las **rutas** alrededor de esta actividad. Los tres empiezan apagados, y Veloq recuerda tu elección por separado para los mapas de actividad, de sección y de ruta.

{{walk activity-layers}}

A su lado hay un botón para el mapa a pantalla completa y una brújula que aparece cuando giras o inclinas el mapa. Toca una sección o la ruta coincidente en el mapa y se abre su pestaña, con la hoja subida desde la altura más baja.

El estilo, el 3D o la cámara con los que dejes una actividad se guardan para esa actividad. Si sales del 3D después de mover la cámara, la imagen del feed se vuelve a dibujar a partir de ella, con opción de deshacer.

## Las pestañas

- **{{label activityDetail.tabs.charts}}** siempre está. Mira [leer los gráficos](../reading-the-charts/).
- **Ejercicios** es la primera pestaña en una sesión de fuerza.
- **Largos** es para una natación en piscina: una tabla por estilo y cada largo.
- **{{label activityDetail.tabs.route}}** compara esta actividad con tus otras en la misma ruta, o dice que todavía no hay coincidencia. Bajo ella, **{{label routeHistory.changesTitle}}** lista cada cambio de una ruta que nombra esta actividad, como unirse a una ruta o moverse la ruta de la que se trazó, con la coincidencia cuando se unió. Una ruta que luego se fusionó sigue listando sus cambios. Toca uno para abrirlo en el historial de esa ruta.
- **{{label activityDetail.tabs.sections}}** tiene una tarjeta por cada sección que cruza la actividad, cada una con un pequeño gráfico de tus tiempos. La línea de arriba cuenta los récords, más rápidos y más lentos, y luego dice cuántas secciones cambiaron, que ninguna cambió o que aún está comprobando. Toca una tarjeta una vez para marcarla en el mapa y otra vez para abrirla. Desliza una para quitarla de esta actividad, con opción de deshacer. Cuando el trazado de una sección se recortó de nuevo o su récord se movió en torno a esta actividad, su tarjeta lo dice en una línea bajo el gráfico. Toca la línea para abrir el historial de esa sección en esa entrada. Debajo de las tarjetas, **{{label sectionHistory.changesTitle}}** guarda los cambios que no tienen tarjeta arriba, como una sección que ya no existe, con el motivo y el récord. Dice dónde estaba la actividad en torno al cambio, nunca que lo causó.

Las pestañas de ruta y secciones aparecen en actividades con GPS, y solo con la coincidencia de rutas activada. Mira [rutas y secciones](../../routes-and-sections/).

## Por qué recibiste una notificación

Una actividad que produjo una notificación muestra, bajo las tarjetas de datos de su pestaña de gráficos, **{{label activity.notificationClaim.title}}**. Contiene la notificación tal como se envió y las cifras con las que se juzgó: tu tiempo en una sección frente al tiempo a batir, o los vatios de un escalón de umbral. Si la coincidencia de ruta no se había resuelto cuando se envió la notificación, lo dice. Una actividad que no produjo ninguna no muestra nada.

## El plan que seguía

Una actividad que Veloq grabó mientras seguía un plan muestra **{{label activityDetail.planSteps.title}}** en su pestaña de gráficos, una fila por paso en el orden del plan. **{{label activityDetail.planSteps.planned}}** es el tiempo o la distancia del paso y su objetivo tal como lo escribió el plan. **{{label activityDetail.planSteps.done}}** es lo que duró el paso y el promedio simple del flujo en la medida del objetivo: vatios, frecuencia cardíaca o ritmo. Un paso al que la grabación no llegó dice **{{label activityDetail.planSteps.notReached}}**. Nada se puntúa, se marca ni se colorea.

Solo una grabación que siguió sus pasos sabe dónde estaba cada uno. Cualquier otra actividad que tenga una entrada del plan con pasos muestra una segunda lista **{{label activityDetail.planSteps.title}}** con solo los pasos planificados de la entrada, con el tiempo o la distancia de cada uno, y sus vueltas se quedan en su propia lista. Ninguna fila une un paso con una vuelta, aunque los conteos coincidan.

## Tarjetas de datos

Bajo los gráficos hay tarjetas de carga de entrenamiento, potencia, frecuencia cardíaca, cadencia, velocidad o ritmo, terreno nuevo, energía y condiciones. Una tarjeta aparece cuando la actividad tiene esa cifra, y se omite cuando su flujo ya es un carril del gráfico. Toca una tarjeta para ver la hoja que hay detrás: el máximo, las cifras que lo acompañan y, en la frecuencia cardíaca, la frecuencia en reposo y la variabilidad de ese día.

Una carrera o natación que movió tu velocidad crítica muestra el escalón en su tarjeta de ritmo, en lugar del máximo: **{{label statsScreen.criticalSpeed}}**, el ritmo que alcanzó y los segundos que movió el ritmo. El escalón del eFTP de una actividad de ciclismo aparece igual en su tarjeta de potencia. Un escalón que deja igual el ritmo impreso no se muestra. Una bajada se muestra tal cual.

Algunas dicen de dónde vienen:

- **Necesita intervals.icu** ocupa el lugar de la recuperación de la frecuencia cardíaca, el esfuerzo o el clima, en una actividad que intervals.icu no ha servido.
- **Terreno nuevo** es la proporción de cuadrados del mapa que tocaste y que ninguna actividad anterior había tocado. Mira [terreno nuevo](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** da la temperatura según el clima que intervals.icu guarda para la actividad, y la tarjeta nombra a intervals.icu. Sus detalles dan el rango de temperatura y de sensación térmica, el rango de viento, la racha máxima y la dirección de la que venía el viento, como {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} y {{label activity.stats.windFrom}}, leídos de las series de clima que guarda intervals.icu. Una fila aparece solo para una serie guardada. Una lectura de sensor es de tu dispositivo, y la tarjeta la nombra **{{label activity.stats.deviceSensor}}**.

## Dónde está

Al pie de la primera pestaña, los gráficos o los ejercicios de una sesión de pesas, hay una fila: **{{label activity.places.title}}**. Dice **{{label activity.places.thisPhone}}** y cada servicio que guarda la actividad, o lo único que merece una mirada, como **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Tócala para ver la historia completa.

{{walk activity-places-sheet}}

La lista tiene una línea por lugar, y cada lugar afirma solo lo que Veloq vio:

- **{{label activity.places.onThisPhone}}** es tu biblioteca. Dice cuándo se conserva el archivo original, y cuándo grabó Veloq la actividad por su cuenta.
- **intervals.icu** figura como comprobada el día en que su lista completa nombró la actividad por última vez, como subida el día en que leyó de vuelta una subida, o como ya no está desde el día en que Veloq notó que salió de la lista. Una copia en otra cuenta no dice nada sobre el presente.
- **Garmin** se lee el día en que Veloq lo leyó. Una actividad que intervals.icu recibió de Garmin dice que vino de Garmin, lo que no es lo mismo que estar en Garmin hoy.
- **{{label activity.places.watch.name}}** es un reloj Garmin con cable, leído el día en que Veloq lo leyó, o ahora mismo mientras está conectado. Mira [Un reloj Garmin con cable](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** y **{{label activity.places.files}}** dicen cuándo se leyeron.

Bajo cada lugar está lo que aportó, como el mapa, los gráficos, las vueltas o las series. Un lugar que no aportó nada no figura con nada, así que la frecuencia cardíaca solo se nombra cuando se registró una fuente para ella.

Bajo los lugares, **{{label activity.places.changes.title}}** lista lo que Veloq notó que cambió, lo más nuevo primero, cada uno con su día y su motivo. Una cifra que se movió muestra el valor anterior y el nuevo, y dice si intervals.icu envió un valor nuevo, Veloq lo midió otra vez o un archivo unido dio un registro más completo. Una fuente que la actividad dejó dice por qué la actividad se quedó. Varios cambios de una misma cifra en un día se muestran como una sola línea. Sin nada registrado, el grupo dice **{{label activity.places.changes.none}}**, lo cual no afirma que nunca haya cambiado nada.

Desde la lista puedes abrir la actividad en intervals.icu, subir o reintentar una grabación que hizo Veloq, conectar Garmin o desemparejar una sesión de pesas. Cualquier actividad cuyo archivo Veloq conservó, una importación incluida, también puede subir a intervals.icu, y volver a subir cuando intervals.icu ya no la tiene. Nada sube hasta que tocas.

Si no se pudo leer una parte de la actividad, un aviso dice cuál, el recorrido o los flujos.

## Una actividad que no puedes abrir

Una actividad que se eliminó abre una página con su nombre, deporte, día y distancia, y el día en que se fue. Dice el motivo cuando lo sabe: salió de intervals.icu, se borró en el almacén de salud de donde venía o la quitaste en Veloq. No hay reintento, porque no queda nada que descargar.

Si los datos guardados de una actividad están dañados y no queda ninguna copia desde la que reconstruirlos, la página lo dice, con el día en que Veloq lo descubrió. Veloq prueba primero sus copias, así que solo verás esto cuando se hayan agotado.
