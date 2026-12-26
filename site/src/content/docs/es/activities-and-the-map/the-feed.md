---
title: El feed
description: La lista de actividades de la primera pestaña, la tarjeta de arriba y lo que lleva cada tarjeta.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

La pestaña **{{label navigation.feed}}** es donde Veloq se abre. Lo más nuevo primero, hasta donde hayas sincronizado.

{{walk tab-feed}}

## La lista

Desplázate y se cargan las actividades más antiguas. Tira hacia abajo y Veloq sincroniza. El botón de grabar se aparta mientras bajas y vuelve cuando subes.

## La tarjeta de resumen

Arriba hay una tarjeta con una cifra principal y una línea por la que puedes arrastrar el dedo. El botón pequeño de su esquina superior derecha muestra el periodo: 1W, 1M, 3M, 6M o 1Y. Tócalo para pasar al siguiente, y 1Y vuelve a 1W. Se abre en 1M. Bajo la línea de la tarjeta hay hasta cuatro cifras más pequeñas. Toca una y se abre su gráfico. Qué cifras se muestran lo eliges tú en **{{label settings.summaryCard}}**, dentro de Ajustes. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Si ninguna de tus fuentes trae variabilidad de la frecuencia cardíaca, frecuencia cardíaca en reposo o peso, esas cifras se omiten en lugar de mostrarse vacías.

Una biblioteca sin fuente de forma física no tiene nada que graficar, así que la tarjeta empieza con el tiempo de la semana, en horas y minutos, con el número de actividades de la semana y tu peso al lado, y sin línea. Una semana sin actividad dice 0 min. Sin datos de forma y con la biblioteca vacía, la tarjeta se oculta. Elige una cifra principal propia en **{{label settings.summaryCard}}** y esa elección se respeta.

## Una tarjeta

Cada actividad es una tarjeta:

- una imagen del recorrido, o nada cuando no hay GPS y en su lugar sale una tarjeta más pequeña;
- el deporte, el nombre y la fecha, y el nombre de la fuente cuando no vino de intervals.icu;
- distancia, tiempo en movimiento y desnivel. Una cifra que es cero se omite;
- una barra del tiempo que pasaste en cada zona, hasta siete, por potencia donde el deporte la tiene y por frecuencia cardíaca en los demás casos;
- primero el ritmo medio para una carrera, caminata, excursión o natación, y luego la carga, la frecuencia cardíaca media y la potencia media.

En una tarjeta pueden ir dos chips. Uno dice que marcaste un récord en una ruta, o cuánto te faltó para tu mejor marca. El otro dice que una sección de ella es un récord o una mejora. Toca cualquiera para abrir esa parte de la actividad.

Una sesión de fuerza tiene una tarjeta de músculos trabajados en lugar de un mapa. Una descarga fallida lo dice en la tarjeta, con un botón para reintentar.

## Mantén pulsada una tarjeta

Mantener pulsada una tarjeta abre un menú: ver detalles, compartir, editar las estadísticas de la tarjeta, elegir un estilo de mapa solo para esa actividad, activar el terreno 3D y restablecer todo al valor por defecto. Compartir aparece solo cuando intervals.icu le puso nombre a la actividad, y lo que comparte es el enlace de esa página.

## El primer arranque

Con la biblioteca vacía, el feed dice qué está esperando: la primera descarga, un inicio de sesión, una sincronización en pausa o que todavía no hay nada. Cada uno de esos casos tiene un botón para el paso siguiente.

## Lo que el feed no tiene

El feed no tiene calendario. El entrenamiento planificado de hoy está en la primera página de Insights, y el calendario del año está en Fitness. Tampoco hay una fila de totales, solo un conteo mientras filtras. Mira [encontrar una actividad](../finding-an-activity/).
