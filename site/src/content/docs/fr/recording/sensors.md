---
title: Capteurs
description: Appairer une ceinture cardio, un capteur de puissance ou de cadence, et ce que fait Veloq quand deux d'entre eux envoient la même chose.
sidebar:
  order: 3
translatedFrom: f0424948bdaef00960911befd0d60ee145959844
claims:
  - says: Veloq reads heart rate, cycling power, cycling speed and cadence, and running speed and cadence sensors over Bluetooth LE.
    proof: src/features/sensors/lib/gatt.ts
  - says: The wheel speed and distance of a cycling speed and cadence sensor are not recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: A sensor that is connected and sends nothing is flagged, and one fresh reconnect is tried while the sensor is still sending its signal.
    proof: src/features/sensors/lib/connectionHealth.ts
  - says: When two sensors send the same kind of reading, one is recorded, and the athlete picks which.
    proof: src/features/sensors/lib/sensorSource.ts
  - says: A reading older than a few seconds is no longer used as the current value.
    proof: src/features/recording/lib/sensorSamples.ts
  - says: The demo has simulated heart rate, power and cadence sensors.
    proof: src/features/sensors/lib/simulatedSensors.ts
---

Un capteur donne à un enregistrement ce qu'un téléphone ne peut pas mesurer : ta fréquence cardiaque, ta puissance, ta cadence. Veloq leur parle en Bluetooth, donc il n'y a rien à installer sur le capteur.

## Appairer un capteur

Ouvre **{{label navigation.settings}}**, puis **{{label sensors.title}}** sous **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Réveille d'abord le capteur : mets la ceinture, ou fais tourner les manivelles. Appuie ensuite sur **{{label sensors.scan}}**, puis sur **{{label sensors.pair}}** à côté du tien. Les capteurs appairés se reconnectent tout seuls quand tu démarres un enregistrement. Une tuile de fréquence cardiaque, de puissance ou de cadence ne s'affiche par défaut qu'une fois appairé un capteur qui la fournit, et elle revient au démarrage suivant après l'appairage. Tu peux aussi appuyer sur la pastille capteur de l'écran de démarrage.

## Ce qu'il sait lire

| Capteur | Veloq enregistre |
|---|---|
| Fréquence cardiaque | La fréquence cardiaque. Pas les intervalles battement à battement. |
| Puissance vélo | La puissance et la cadence. |
| Vitesse et cadence vélo | La cadence. Pas la vitesse de roue ni la distance. |
| Vitesse et cadence de course | La cadence de course, et la vitesse sur une course en intérieur. |

Il n'y a aucun pilotage d'home trainer connecté, et pas d'ANT+. Le niveau de batterie d'un capteur est affiché une seule fois, à sa connexion.

## Deux capteurs, une seule mesure

Si deux capteurs envoient la même chose, disons une ceinture et une montre qui envoient toutes deux la fréquence cardiaque, Veloq en enregistre un seul. Appuie sur la ligne qui indique « Record heart rate from » et sur le nom de l'autre capteur pour changer.

## Quand ça ne se connecte pas

- **Le Bluetooth est coupé.** Veloq te le dit, et sur Android propose de l'activer.
- **Autorisation.** Android 12 et suivants demande l'accès aux appareils à proximité. Android 11 et antérieurs exige l'autorisation de localisation, avec la localisation activée, parce que c'est ainsi que ces versions trouvent les appareils Bluetooth. Un iPhone demande le Bluetooth la première fois.
- **Connecté, sans données.** Le statut indique **{{label sensors.status.noData}}** après une courte attente sans mesure. Si le capteur envoie encore son signal, Veloq se reconnecte une fois. Certains capteurs demandent d'activer la diffusion, et le message dit lesquels.

Une mesure vieille de plus de {{fact recording.sensorStaleSeconds}} secondes n'est plus utilisée comme valeur courante, donc une ceinture qui décroche n'affiche pas indéfiniment son dernier battement.

Dans la démo, les capteurs sont simulés : tu vois les tuiles se remplir sans aucun matériel.
