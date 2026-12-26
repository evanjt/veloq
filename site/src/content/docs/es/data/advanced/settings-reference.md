---
title: La pantalla de Ajustes, fila por fila
description: Dónde está cada ajuste en la pestaña Ajustes, qué filas aparecen solo a veces y qué son las opciones de Pantalla, Mapas y Almacenamiento.
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

Esta es la pestaña Ajustes tal como está construida, grupo por grupo. Una fila marcada como "a veces" está oculta hasta que existe lo que necesita.

## La pestaña, de arriba abajo

Arriba, la fila **{{label settings.account}}**, que abre tu cuenta. Una fila sin conexión aparece encima cuando el teléfono no tiene red, y una tarjeta sobre el permiso de grabación aparece cuando la grabación necesita uno. El icono de dispositivos vinculados está arriba a la derecha de la pestaña.

| Grupo | Filas |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}}, y **{{label layout.editScreens}}**, una fila que lista cada pantalla que puedes ordenar |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (a veces), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}}, y, cuando se ofrecen, {{label support.tipTitle}} y un enlace para suscribirte a intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, y con el modo de depuración desbloqueado, el interruptor {{label settings.debugMode}}, y el panel de desarrollador una vez activado |

Bajo los grupos, la línea de versión. {{fact debug.unlockTaps}} toques sobre ella, cada uno a menos de {{fact debug.unlockSeconds}} segundos del anterior, desbloquean el interruptor **{{label settings.debugMode}}**. Activar el modo de depuración añade el panel de desarrollador y diagnósticos en las páginas de actividad, sección y ruta.

La fila **Backup & restore** lleva una nota en lugar de una fecha mientras las copias están en pausa por la clave de recuperación, y muestra la fecha de la última copia solo mientras la copia automática está activada.

## {{label settings.display}}

**{{label settings.appearance}}** es Sistema, Claro u Oscuro. **{{label settings.units}}** es Automático, Métrico o Imperial, donde Automático usa tu preferencia de intervals.icu cuando hay una conectada, y si no los ajustes regionales del teléfono. **{{label settings.formDisplay}}** es Automático, Absoluto o Porcentaje. **{{label settings.primarySport}}** es Ciclismo, Carrera o Natación. **{{label settings.language}}** lista los idiomas a los que está traducida la app, que son {{fact app.locales.length}} configuraciones regionales contando las variantes.

## {{label settings.maps}}

**{{label settings.terrain3D}}** es Desactivado, Inteligente o Siempre. Inteligente dibuja en 3D las tarjetas del feed y los mapas de actividad cuando el punto más bajo y el más alto de una ruta distan {{fact maps.smartReliefMetres}} m o más. **{{label settings.defaultStyle}}** elige el mapa base, y **{{label settings.smartFallback}}** dice a qué recurre un estilo satelital inteligente donde hay poca imagen. **{{label settings.customiseByActivity}}** fija un estilo de mapa para cada tipo de actividad. El mapa de calor y la lista de actividades ocultas de él también están aquí, y desactivar el mapa de calor borra sus teselas.

## {{label planReminder.pageTitle}}

La página contiene el recordatorio del plan, **{{label planReminder.switch}}**, desactivado hasta que lo actives. Cada mañana nombra las sesiones y carreras del día, no dice nada en un día vacío, y el teléfono guarda 14 días de avisos, así que se detienen si no abres Veloq durante 14 días. Con una cuenta de intervals.icu también tiene un grupo **{{label planExchange.group}}** con **{{label planExchange.switch}}**, desactivado hasta que lo actives, y debajo una línea que dice cuándo envió por última vez y cuántas entradas esperan. Una línea de relojes dice a qué relojes envía intervals.icu los entrenamientos. Lo que envía el interruptor, los dos permisos que pide y lo que hace desactivarlo están en [intercambiar planes](../../../sources/exchanging-plans/).

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** es una de {{fact maps.tileBudgetChoicesMb}} MB, y empieza en {{fact maps.tileBudgetDefaultMb}}. Aquí un megabyte es un millón de bytes. **{{label settings.clearMapCaches}}**, que aparece cuando hay una caché de mapas que borrar, quita las teselas de mapa, las del mapa de calor y las vistas previas en 3D, y vuelven a medida que usas los mapas. **{{label settings.clearAllReload}}** borra las actividades, los trazados y el emparejamiento de rutas en caché y los descarga otra vez, y no está disponible en la demostración. Las actividades y los flujos nunca se borran por antigüedad.

## {{label settings.activityHistory}}

Se muestra solo mientras hay una fuente de intervals.icu conectada. La ventana empieza en {{fact sync.activityDays}} días. El deslizador solo va más atrás, y muestra aproximadamente cuántas actividades son y un mínimo de lo que tardan, porque intervals.icu limita la velocidad a la que se pueden pedir.
