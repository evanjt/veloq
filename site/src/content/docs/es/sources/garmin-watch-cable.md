---
title: Un reloj Garmin con cable
description: Leer actividades directamente de un reloj Garmin conectado a un teléfono Android, qué significa cada mensaje y qué no puede hacer.
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Un reloj Garmin puede pasar sus archivos de actividad al teléfono por el cable de carga. Veloq los lee, se queda con los que le faltan a tu biblioteca y lo hace sin que el reloj sincronice antes con nada. Viene bien para la salida que nunca llegó a Garmin Connect y para un viaje sin cobertura.

## Qué necesitas

- un teléfono Android y el cable que venía con el reloj, con un adaptador si el teléfono tiene otro puerto
- un reloj Garmin en modo USB **teléfono** o **MTP**, no almacenamiento masivo
- la función activada: abre **{{label experimental.title}}** en el grupo **{{label about.developer}}** de Ajustes y activa **{{label experimental.usbWatch.title}}**

Sin ninguna cuenta, la primera pantalla tiene una fila, **{{label login.startWatch}}**, que trae las actividades del reloj por cable. {{label login.watchBrings}}

Es una versión preliminar, así que está desactivada hasta que la actives. Con ella desactivada y un reloj Garmin conectado, el panel de notificaciones la ofrece una vez, y un toque la activa y abre la pantalla del reloj. Esa oferta lee solo la lista de dispositivos conectados del teléfono y nada más.

## Leer el reloj

Conecta el reloj. Aparece una marca de reloj en la barra de título mientras está en el cable, y abre la pantalla del reloj, titulada **{{label watchImport.title}}**.

{{walk watch-import}}

La primera vez, guarda la actividad en el reloj y deja que sincronice antes, y luego toca **{{label watchImport.action.connect}}**. Android pregunta si Veloq puede usar el dispositivo. Veloq lee entonces la lista de archivos del reloj, aparta los que la biblioteca ya tiene y muestra el resto en **{{label watchImport.listTitle}}**. Elige algunos o tómalos todos, y Veloq los copia y los importa como cualquier otro archivo.

Un reloj puede tardar hasta {{fact watch.gettingReadySeconds}} segundos en estar listo, así que dale un minuto antes de ponerte a toquetear.

Una lectura sigue si sales de la pantalla o cierras Veloq. Los archivos ya copiados se conservan, así que un cable desenchufado a medias te cuesta el archivo en curso y nada más. **{{label watchImport.action.cancel}}** para después del archivo en curso.

## Qué significa cada mensaje

| La pantalla dice | Qué significa | Qué hacer |
|---|---|---|
| {{label watchImport.line.absent}} | No hay nada en el cable que el teléfono reconozca. | Comprueba que el cable lleve datos y no solo carga. |
| {{label watchImport.line.preparing}} | El reloj se está abriendo al teléfono. | Espera. |
| {{label watchImport.line.preparingSlow}} | No ha respondido a tiempo. | Haz lo que dice: vuelve a conectar el cable y revisa el modo USB del reloj. |
| {{label watchImport.line.needsTap}} | Android aún no ha dejado entrar a Veloq. | Toca {{label watchImport.action.connect}} y acepta. |
| {{label watchImport.line.busy}} | El reloj está usando su propio almacenamiento, por ejemplo para guardar una actividad. | Espera y vuelve a intentarlo. |
| {{label watchImport.line.ready}} | Todo está en su sitio. | Toca {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | Los archivos que pediste ya están copiados. | Desconecta o lee de nuevo. |
| {{label watchImport.line.stalled}} | El reloj dejó de responder a mitad de la lectura. | Vuelve a conectar el cable e inténtalo una vez más. |
| {{label watchImport.line.unsupported}} | Veloq no pudo comunicarse con este reloj. | Pon su modo USB en teléfono o MTP. |
| {{label watchImport.line.off}} | Dos fallos seguidos, así que la función se desactivó sola. | Toca {{label watchImport.action.turnOn}} cuando quieras volver a intentarlo. |

## Seguridad

Veloq solo lee de tu reloj. No escribe nada en él ni borra nada de él.

Aun así, cualquier conexión USB a un reloj puede reiniciarlo o cortar una grabación en curso, sea lo que sea lo que haya en el otro extremo. Guarda la actividad y sincroniza el reloj antes de conectarlo.

## Lo que no puede hacer

- No funciona en iPhone.
- No llega a un reloj que el teléfono ve como una unidad. Pon el reloj en su modo teléfono o MTP.
- Lee actividades. El sueño y la variabilidad de la frecuencia cardiaca pueden haber salido ya del reloj, así que vienen de tu clave de Garmin o de otra fuente, no del cable.

Una actividad que guarda el reloj aparece en su lista **{{label activity.places.title}}** como **{{label activity.places.watch.name}}**, en [dentro de una actividad](../../activities-and-the-map/inside-an-activity/). Las otras vías de Garmin están en [Garmin](../garmin/).
