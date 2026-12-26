---
title: GPS e pausa automática
description: Com que frequência o celular é consultado, quais posições o Veloq guarda, o que ele faz quando o sinal some e quando uma atividade pausa sozinha.
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

Uma atividade com GPS é uma lista de posições, cada uma com a hora e, em geral, a precisão. Esta página explica com que frequência o Veloq pede uma posição, quais ele guarda e quando uma parada vira pausa.

Você ajusta quase tudo isso em **{{label recording.settings}}**, nos grupos **{{label recording.settingsGps}}** e **{{label recording.settingsAutoPause}}**. O filtro de precisão, o atraso da pausa automática e os limites de velocidade ficam atrás de uma linha no fim da página, **{{label recording.fineTuning}}**, que mostra **{{label recording.fineTuningDefault}}** até você mudar um deles.

## Com que frequência o celular é consultado

**{{label recording.gpsMode}}** escolhe um de três perfis. Cada um define a precisão que o serviço de localização do celular deve buscar e quanto esperar entre uma posição e outra.

| Perfil | Precisão pedida ao celular | Tempo entre posições |
|---|---|---|
| {{label recording.gpsModes.high}} (o padrão) | O melhor que a plataforma oferece para navegação | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Alta | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Equilibrada | {{fact recording.gpsIntervals.batterySaver}} s |

Nenhum deles filtra por distância, então o celular entrega uma posição a cada intervalo, quer você tenha se movido ou não. A pausa automática e a vigilância do sinal precisam dessas posições, e um filtro de distância não mandaria nenhuma enquanto você está parado.

## Quais posições são guardadas

Uma posição é descartada quando é:

- **Imprecisa demais.** Menos precisa que o **{{label recording.accuracyFilter}}**, que fica em {{fact recording.accuracyDefaultMetres}} m até você mudar. Você pode ajustar de {{fact recording.accuracyBoundsMetres.min}} a {{fact recording.accuracyBoundsMetres.max}} m, em passos de 5 m, ou de 15 ft se você usa unidades imperiais. <!-- figure: the stepper's step in src/app/recording-settings.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Uma posição sem valor de precisão é guardada, já que nada diz que ela é imprecisa. Uma posição melhor que {{fact recording.gpsGoodMetres}} m conta como boa no indicador de sinal.
- **Anterior ao início da atividade**, ou seja, uma posição que o celular lembrava de antes ou de outro lugar.
- **Não mais nova que a última guardada.** O monitoramento em primeiro plano e a tarefa em segundo plano podem entregar posições na hora em que o app sai da tela, e só a mais nova é usada.
- **Longe demais para ser verdade.** Veja a próxima seção.

### A proteção contra saltos

Um salto entre duas posições que implique uma velocidade acima de um teto é ruído de GPS, um reflexo numa parede ou uma primeira posição que caiu na rua errada, e é recusado. O teto segue o esporte.

| Família de esporte | Teto |
|---|---|
| Ciclismo, e qualquer esporte que não seja corrida ou caminhada | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Corrida | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Caminhada | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Se {{fact recording.reanchorFixes}} posições recusadas seguidas concordam entre si, a primeira posição era a errada. O trajeto então continua do novo lugar e não soma distância no salto, como acontece com qualquer lacuna.

### Distância, velocidade e subida

A distância é a soma dos trechos em linha reta entre as posições guardadas. A velocidade na tela é esse trecho dividido pelo seu tempo. A subida no bloco ao vivo é a média de três leituras de altitude, e uma subida ou descida só conta quando passa de {{fact recording.elevationGainMetres}} m em relação ao último nível contado. A tela de revisão, a gravação salva e o arquivo enviado usam o valor de subida do próprio motor, então o bloco ao vivo pode mostrar um número um pouco diferente do da atividade pronta.

## Quando o sinal some

O Veloq fica de olho em lacunas nas posições.

- **Uma atividade que não teve nenhuma posição desde o início** mostra um aviso depois de {{fact recording.gpsWarningSeconds}} s, e depois de {{fact recording.gpsAlertSeconds}} s o aviso ganha botões: **{{label recording.gpsAlertStop}}** e uma ação que ataca a causa: abrir os ajustes do celular, ligar a localização ou permitir a localização precisa. Ele diz a causa quando a conhece: localização desligada no celular, ou só localização aproximada concedida. Ele fica no topo da tela de gravação e nunca a cobre, então a atividade continua à vista e **{{label recording.controls.pause}}** continua à mão. Feche-o para seguir sem GPS. Quando a permissão é aproximada, esse aviso aparece logo no início, e o posterior não se repete.
- **Um sinal perdido mais adiante na atividade** mostra o aviso depois de {{fact recording.gpsWarningSeconds}} s sem posição, e nenhum alerta. O aviso some quando uma posição volta.

Uma permissão de localização recusada pausa a atividade. Com permissão aproximada, toda posição é descartada, porque a localização aproximada é grosseira demais para desenhar um trajeto. No Android o app pode ligar a localização ou melhorar a permissão por dentro. No iOS ele só consegue abrir os Ajustes do sistema.

## Pausa automática

A pausa automática vem ligada por padrão e só funciona em atividades com GPS. Ela para o relógio quando você não está se movendo e o liga de novo quando você volta a se mover.

{{diagram auto-pause-decides}}

### O que conta como parada

A velocidade de parada depende da família do esporte. Abra **{{label recording.fineTuning}}** e mude-a em **{{label recording.settingsAutoPauseThreshold}}**, de {{fact recording.autoPauseSpeedBoundsKmh.min}} a {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Família de esporte | Velocidade de parada |
|---|---|
| Ciclismo | abaixo de {{fact recording.autoPauseKmh.cycling}} km/h |
| Corrida | abaixo de {{fact recording.autoPauseKmh.running}} km/h |
| Caminhada e qualquer outro esporte | abaixo de {{fact recording.autoPauseKmh.walking}} km/h |

Um esporte que não é ciclismo nem corrida usa o menor valor. Se a velocidade de parada fosse alta demais, tiraria movimento de verdade da média. Se fosse baixa demais, só sobraria a oscilação do GPS.

### Por quanto tempo, e como retoma

- A velocidade precisa ficar abaixo da velocidade de parada durante o **{{label recording.autoPauseDelay}}**, {{fact recording.autoPauseWaitSeconds}} s por padrão, que você pode ajustar de {{fact recording.autoPauseWaitBoundsSeconds.min}} a {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Ela nunca dispara antes do seu primeiro movimento. Quem ainda está encaixando o pé no pedal na largada não é pausado.
- A pausa é datada de quando você parou, não de quando o Veloq percebeu, então a espera não entra no tempo em movimento.
- A atividade retoma quando você chega a {{fact recording.autoPauseResumeFactor}} vezes a velocidade de parada. A folga entre as duas existe para que o ruído de velocidade perto do limite não pause e retome a atividade sem parar.
- Uma pausa que você mesmo fez nunca é retomada por você. Só uma pausa feita pela pausa automática termina quando você sai andando.
- Se você desligar a pausa automática enquanto ela está pausando você, essa pausa passa a ser sua e só termina quando você tocar em **{{label recording.controls.resume}}**.
