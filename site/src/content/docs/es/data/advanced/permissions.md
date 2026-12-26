---
title: Permisos
description: Cada permiso que Veloq le pide al teléfono, cuándo lo pide y qué hace sin cada uno.
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq pide un permiso en el momento en que una función lo necesita y no al arrancar, y funciona sin los que rechazas, salvo donde la tabla dice qué se detiene.

Veloq funciona en {{fact os.iosMin}} y posteriores en iPhone, y en Android {{fact os.androidMin}} y posteriores.

| Permiso | iPhone | Android | Se pide cuando |
|---|---|---|---|
| Ubicación | Mientras usas la app. Siempre se pide una vez, para empezar desde Siri, el Centro de control o un widget | Mientras usas la app | Empiezas a grabar, o pides tu posición en un mapa |
| Bluetooth | Sí | Buscar y conectar | Vinculas un sensor |
| Cámara | Sí | Sí | Escaneas una contraseña de aplicación de Nextcloud, o el código de un ordenador que vinculas |
| Notificaciones | Sí | Sí | Activas las notificaciones |
| Salud | Apple Health, solo lectura | Health Connect, solo lectura | Lo añades como fuente |
| Red local | Sí | No se pide | Un ordenador de tu red encuentra tu teléfono para vincularse |
| Face ID, huella o PIN | Face ID o Touch ID, si no el código | Huella o PIN | Muestras la clave de recuperación, o abres Veloq con el Bloqueo de la app activado. No se pide nada en un teléfono sin bloqueo |

Un iPhone reciente también puede exigir Face ID para cualquier app desde la pantalla de inicio. Ese es el bloqueo propio del teléfono y es distinto del [Bloqueo de la app](../../../backup-and-privacy/app-lock/) de Veloq.

## intervals.icu

Este es el permiso sobre tu cuenta de intervals.icu, no sobre el teléfono. Iniciar sesión con OAuth pide acceso de lectura a actividades, bienestar, el calendario y los ajustes, y nada más.

| Permiso | Cuándo se pide | Para qué sirve |
|---|---|---|
| Escritura de actividades | Tu primera grabación, o el interruptor de abajo | Subir una grabación y enviar emparejamientos |
| Escritura del calendario | Activar **{{label planExchange.switch}}** | Enviar tus propias entradas del plan y sus cambios |

Los dos se piden juntos, en una sola página, con el toque del propio interruptor. Rechazar la escritura del calendario deja el interruptor desactivado. Rechazar la escritura de actividades envía las entradas y mantiene los emparejamientos en Veloq. Una clave de API personal ya tiene ambos y no muestra ninguna página. Consulta [intercambiar planes](../../../sources/exchanging-plans/).

## Ubicación

La grabación la usa para dibujar tu trazado, y los mapas para mostrar dónde estás. En un iPhone, **Siempre** es opcional y se pide una vez, cuando hay en marcha una actividad que empezaste desde una superficie de inicio rápido. Si la rechazas, toda actividad iniciada en la app sigue grabando con el permiso Mientras se usa.

Android no tiene ubicación en segundo plano en Veloq. Una grabación es un servicio en primer plano que muestra una notificación mientras la actividad está en marcha, y funciona solo con el permiso de primer plano.

## Bluetooth

Veloq se conecta a sensores de frecuencia cardiaca, potencia y cadencia. En Android 12 y posteriores, buscar no necesita permiso de ubicación. En Android 11 y anteriores, Veloq usa los permisos de Bluetooth antiguos, que declara solo para esas versiones, y se aplican las reglas propias de Android para ellos. Un teléfono sin hardware Bluetooth sigue ejecutando Veloq, y la pantalla de sensores lo dice.

## Cámara

Para dos códigos: el código QR de una contraseña de aplicación de Nextcloud, cuando configuras una copia de seguridad por WebDAV, y el código de un ordenador cuando vinculas uno. No graba sonido.

## Salud

En un iPhone Veloq lee entrenamientos de Apple Health, con sus rutas, frecuencia cardiaca, potencia, cadencia, velocidad y distancia, y con el bienestar activado, frecuencia cardiaca en reposo, variabilidad de la frecuencia cardiaca, sueño, peso y pasos. En Android, Health Connect da lo mismo mediante los permisos de lectura que declara Veloq: ejercicio y sus rutas, frecuencia cardiaca, potencia, velocidad, distancia, desnivel positivo, frecuencia cardiaca en reposo, variabilidad de la frecuencia cardiaca, sueño, peso y el historial más antiguo. Veloq pide leer de cualquiera de los dos y no declara ninguna escritura.

## Lo que Veloq le pide a Android que no tenga

Veloq bloquea los permisos de grabar audio, dibujar sobre otras apps, y leer y escribir en el almacenamiento compartido. El selector de archivos del propio teléfono es lo que deja a Veloq leer un archivo que eliges.

## Red local y la clave de recuperación

Un ordenador de la misma red encuentra tu teléfono por la red local, e iOS te pregunta antes. La clave de recuperación se muestra después de que el bloqueo propio del teléfono confirme que eres tú, donde hay un bloqueo.
