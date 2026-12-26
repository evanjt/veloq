---
title: Sensores
description: Emparejar una banda de frecuencia cardíaca, un medidor de potencia o un sensor de cadencia, y qué hace Veloq cuando dos envían lo mismo.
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

Un sensor le da a una grabación lo que un teléfono no puede medir: tu frecuencia cardíaca, tu potencia, tu cadencia. Veloq habla con ellos por Bluetooth, así que no hay nada que instalar en el sensor.

## Emparejar uno

Abre **{{label navigation.settings}}**, luego **{{label sensors.title}}** en **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Despierta primero el sensor: ponte la banda o gira las bielas. Luego toca **{{label sensors.scan}}** y **{{label sensors.pair}}** junto al tuyo. Los sensores emparejados se reconectan solos cuando empiezas una grabación. Un mosaico de frecuencia cardíaca, potencia o cadencia solo se muestra por defecto cuando hay emparejado un sensor que la aporta, y vuelve en el siguiente inicio después de emparejar uno. También puedes tocar la ficha del sensor en la pantalla de grabación.

## Qué puede leer

| Sensor | Veloq registra |
|---|---|
| Frecuencia cardíaca | Frecuencia cardíaca. No los intervalos entre latidos. |
| Potencia de ciclismo | Potencia y cadencia. |
| Velocidad y cadencia de ciclismo | Cadencia. No la velocidad de la rueda ni la distancia. |
| Velocidad y cadencia de carrera | Cadencia de carrera, y velocidad en una carrera bajo techo. |

No hay control de un rodillo inteligente ni ANT+. El nivel de batería de un sensor se muestra una vez, cuando se conecta.

## Dos sensores, una lectura

Si dos sensores envían lo mismo, por ejemplo una banda y un reloj que mandan frecuencia cardíaca, Veloq registra uno de ellos. Toca la línea que dice "Record heart rate from" y el nombre del otro sensor para cambiar.

## Cuando no se conecta

- **El Bluetooth está apagado.** Veloq lo dice y, en Android, ofrece encenderlo.
- **Permiso.** Android 12 y posteriores piden dispositivos cercanos. Android 11 y anteriores necesitan el permiso de ubicación, con la ubicación activada, porque así encuentran esas versiones los dispositivos Bluetooth. Un iPhone pide Bluetooth la primera vez.
- **Conectado, sin datos.** El estado dice **{{label sensors.status.noData}}** tras una breve espera sin ninguna lectura. Si el sensor sigue enviando su señal, Veloq se reconecta una vez. Algunos sensores necesitan que se active la transmisión, y el mensaje dice cuáles.

Una lectura de más de {{fact recording.sensorStaleSeconds}} segundos ya no se usa como valor actual, así que una banda que se desconecta no sigue mostrando su último latido.

En la demo los sensores están simulados, así que puedes ver cómo se llenan los mosaicos sin ningún equipo.
