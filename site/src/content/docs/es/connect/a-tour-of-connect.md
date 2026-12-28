---
title: Un recorrido por Connect
description: El marco de la página de Connect, las páginas que tiene, lo que puede hacer que el teléfono no y lo que solo existe en el teléfono.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect es Veloq en una pantalla grande, leyendo la biblioteca de tu teléfono. Esta página es un mapa de ello. [Vincular un ordenador](../linking-a-computer/) va primero si todavía no lo has hecho.

{{walk connect-frame}}

## El marco

A la izquierda está la barra lateral, en grupos. **Training** contiene Activities, Calendar, Map, Routes y Sections. **Analysis** contiene Fitness, Volume, Curves, Zones, Periods, Explore e Insights. **Strength** contiene Strength, Exercises y Workouts. Library y Settings quedan al pie, y una Live session aparece en la barra superior solo mientras el teléfono está grabando una.

Arriba están la búsqueda, la pastilla de conexión y un menú de la cuenta con el idioma, el tema, el tamaño del texto, el interruptor de la copia y otro para desactivar los atajos de una sola tecla. Pulsa `Ctrl K` (`⌘ K` en un Mac) para la paleta de comandos, y `?` para las teclas. Cada página tiene también una tecla corta, listada en [atajos de teclado](../advanced/keyboard-shortcuts/).

Cada página, filtro y selección está en la dirección, así que Atrás funciona, un marcador te devuelve a la misma tabla filtrada, y un enlace copiado abre la misma vista en otro navegador vinculado.

## Lo que añade una pantalla grande

- **Activities** es una sola tabla con todo, con filtros por deporte, distancia, tiempo y más, columnas que eliges y redimensionas, totales y agrupación por etiqueta. Selecciona filas para compararlas, etiquetarlas, ocultarlas del mapa de calor o exportarlas.
- **Compare** pone dos o más actividades, secciones o ejercicios sobre un mismo conjunto de ejes.
- **Fitness, Volume, Curves, Zones y Periods** toman un rango de fechas y lo dibujan más grande de lo que cabe en un teléfono. Periods pone dos rangos lado a lado.
- **Explore** representa cualquier cifra frente a cualquier otra y ajusta una línea. [Las páginas de análisis](../advanced/the-analysis-pages/) explican cómo.
- **Sections** y **Routes** tienen las listas y la edición. La página de una sección guarda su historial bajo la pestaña {{label connectPage.sections.history}}, y la de una ruta termina con el suyo, una página a la vez. Una sección que ya no existe sigue mostrando su historial, y el enlace de cambio de una actividad lo abre en esa entrada. El [laboratorio de detección](../advanced/the-detection-lab/) prueba ajustes de secciones en un mapa antes de que los conserves.
- **Workouts** crea un entrenamiento de fuerza guardado con un teclado.

Las vistas que guardas se conservan en el teléfono, así que todos los navegadores vinculados las ven.

## Gráficos y tablas como archivos

Cada gráfico tiene un menú para verlo como tabla, guardar el CSV o guardar una imagen. Una tabla guarda las columnas que ves.

## Cambiar cosas

Las ediciones hechas aquí se hacen en el teléfono. Cuando un cambio se puede deshacer, su aviso ofrece deshacer, y `Ctrl Z` deshace el último. Un cambio necesita el teléfono: si Veloq no está abierto y delante de ti, la página lo dice y espera. Leer funciona sin él.

## Trabajos en segundo plano

Library lista cada trabajo que ejecuta el teléfono, bajo su grupo. Cada fila muestra el estado del trabajo, qué espera y su última ejecución. Un ordenador que vinculaste con permiso de edición también recibe los botones que el teléfono ofrece para ese trabajo, como Pause y Run now. Cancelar una copia de seguridad o una ejecución de secciones pregunta primero, igual que en el teléfono. Un ordenador vinculado en solo lectura ve la lista y ningún botón.

## Lo que se queda en el teléfono

Algunos ajustes se leen aquí y se cambian en el teléfono: mapas, la tarjeta de resumen y las notificaciones, y la página de copia de seguridad solo informa. Los sensores, la grabación, tu cuenta, la copia de seguridad y su restauración, y vaciar la caché son solo del teléfono. No hay forma de borrar una sola actividad, ni aquí ni en el teléfono fuera de un panel de depuración. Ocultarla del mapa de calor, dejarla fuera de una ruta y borrar toda la biblioteca son las opciones que existen.

## Trabajar sin el teléfono

Con la copia activada, las páginas que ya se guardaron se abren sin el teléfono y dicen **As of** con la hora. Una página que no se guardó dice que necesita tu teléfono. [Vincular un ordenador](../linking-a-computer/) explica cómo desactivar la copia.
