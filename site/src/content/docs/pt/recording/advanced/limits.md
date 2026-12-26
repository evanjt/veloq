---
title: Limites
description: O que a gravação não faz, os valores que a limitam e onde a tela ao vivo e a atividade salva podem diferir.
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

Estas são as bordas da gravação como ela está hoje, escritas para você não procurar algo que não existe.

## O que ela não faz

- **Ela não fala.** Não há treino por voz. Um leitor de tela lê os avisos, o banner de parcial e o início e o fim de um descanso, e o Veloq não fala nada por conta própria.
- **Ela não marca volta sozinha.** Uma volta vem do botão **Volta** ou da notificação do Android. O banner de parcial que mostra cada quilômetro ou milha não é uma volta e não é escrito no arquivo.
- **Ela não segue uma seção.** Só as suas próprias rotas salvas podem ser seguidas.
- **Ela não começa sozinha de fora do app.** As ações rápidas do ícone, o tile das configurações rápidas, um atalho e um botão de widget abrem o Veloq com o esporte escolhido, e você ainda aperta Iniciar. Um toque no bolso, portanto, não grava nada.
- **Ela não envia para nenhum lugar além do intervals.icu.** Nada é escrito no Garmin, no Apple Health nem no Health Connect.
- **Ela não tira velocidade de um sensor de roda.** Um sensor de velocidade e cadência dá a cadência. As leituras da roda são lidas e descartadas.
- **Ela não dá distância a uma atividade indoor**, a menos que um foot pod de corrida mande uma. Um pedal no rolo não tem.
- **Ela não controla um rolo inteligente**, e não grava intervalos entre batimentos nem a frequência cardíaca na tela de bloqueio.
- **Ela não tem exercícios personalizados** num treino de força, e um treino salvo não pode ser renomeado nem apagado no celular. Isso você faz no navegador vinculado.

## Valores que a limitam

- Uma leitura de sensor com mais de {{fact recording.sensorStaleSeconds}} s não é gravada. No arquivo, uma lacuna é escrita como sem leitura, nunca como zero.
- A importação de um arquivo de treino é recusada acima de {{fact recording.workoutImportMaxSteps}} passos executados, depois de as repetições serem escritas por extenso.
- Um envio que falha é tentado {{fact recording.uploadRetries}} vezes no total. A espera entre as tentativas começa em {{fact recording.uploadBackoffSeconds}} s, dobra a cada falha e para de crescer em {{fact recording.uploadBackoffCapMinutes}} minutos. Em repouso, a fila olha de novo a cada {{fact recording.uploadRestMinutes}} minutos. Depois disso, a atividade espera por **Enviar** em Minhas gravações. Uma atividade que o intervals.icu recusa é mantida, e diz isso.
- A cópia da atividade no celular some quando o envio é confirmado, depois que o Veloq leu de volta a atividade enviada. A atividade fica na biblioteca como a atividade sincronizada.

## Onde a tela ao vivo e a atividade salva podem diferir

- A subida no tile ao vivo é calculada uma leitura por vez. A tela de revisão, a gravação salva e o arquivo enviado usam o valor do motor.
- As séries de aquecimento aparecem na tela ao vivo, mas não no arquivo nem no resumo.
- Um arquivo de força e um envio seguem as mesmas regras de uma atividade.
