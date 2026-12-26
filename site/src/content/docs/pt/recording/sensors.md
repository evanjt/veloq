---
title: Sensores
description: Parear uma cinta de frequência cardíaca, um medidor de potência ou um sensor de cadência, e o que o Veloq faz quando dois deles enviam a mesma coisa.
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

Um sensor dá à gravação o que um celular não consegue medir: sua frequência cardíaca, sua potência, sua cadência. O Veloq fala com eles por Bluetooth, então não há nada para instalar no sensor.

## Parear um

Abra **{{label navigation.settings}}** e depois **{{label sensors.title}}**, em **{{label settings.groupCollects}}**.

{{walk settings-sensors}}

Acorde o sensor primeiro: vista a cinta ou gire os pedais. Depois toque em **{{label sensors.scan}}** e em **{{label sensors.pair}}** ao lado do seu. Sensores pareados reconectam sozinhos quando você inicia uma gravação. Um bloco de frequência cardíaca, potência ou cadência só aparece por padrão depois que um sensor que o fornece é pareado, e volta no próximo início após o pareamento. Você também pode tocar no chip do sensor na tela de gravação.

## O que ele consegue ler

| Sensor | O Veloq grava |
|---|---|
| Frequência cardíaca | Frequência cardíaca. Não os intervalos batimento a batimento. |
| Potência de ciclismo | Potência e cadência. |
| Velocidade e cadência de ciclismo | Cadência. Não a velocidade da roda nem a distância. |
| Velocidade e cadência de corrida | Cadência de corrida e, numa corrida indoor, a velocidade. |

Não há controle de rolo inteligente nem ANT+. O nível de bateria de um sensor aparece uma vez, quando ele conecta.

## Dois sensores, uma leitura

Se dois sensores enviam a mesma coisa, digamos uma cinta e um relógio enviando frequência cardíaca, o Veloq grava só um deles. Toque na linha "Gravar frequência cardíaca de" e no nome do outro sensor para trocar.

## Quando não conecta

- **O Bluetooth está desligado.** O Veloq avisa e, no Android, oferece ligá-lo.
- **Permissão.** O Android 12 e posteriores pedem dispositivos por perto. O Android 11 e anteriores precisam da permissão de localização, com a localização ligada, porque é assim que essas versões encontram dispositivos Bluetooth. O iPhone pede o Bluetooth na primeira vez.
- **Conectado, sem dados.** O status mostra **{{label sensors.status.noData}}** depois de uma espera curta sem nenhuma leitura. Se o sensor ainda está enviando o sinal, o Veloq reconecta uma vez. Alguns sensores precisam do envio (broadcast) ligado, e a mensagem diz quais.

Uma leitura com mais de {{fact recording.sensorStaleSeconds}} segundos deixa de ser usada como valor atual, para que uma cinta que perde o sinal não fique mostrando o último batimento.

No demo, os sensores são simulados, então você vê os blocos se encherem sem nenhum hardware.
