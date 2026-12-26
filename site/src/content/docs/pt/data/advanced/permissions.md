---
title: Permissões
description: Cada permissão que o Veloq pede ao celular, quando pede e o que ele faz sem cada uma.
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
O Veloq pede uma permissão no momento em que um recurso precisa dela e não ao abrir, e funciona sem as que você recusar, exceto onde a tabela diz o que para.

O Veloq roda no {{fact os.iosMin}} e posteriores no iPhone, e no Android {{fact os.androidMin}} e posteriores.

| Permissão | iPhone | Android | Pedida quando |
|---|---|---|---|
| Localização | Durante o uso do app. Sempre é pedida uma vez, para iniciar pela Siri, pela Central de Controle ou por um widget | Durante o uso do app | Você começa a gravar, ou pede a sua posição num mapa |
| Bluetooth | Sim | Buscar e conectar | Você pareia um sensor |
| Câmera | Sim | Sim | Você escaneia uma senha de app do Nextcloud, ou o código de um computador que vai vincular |
| Notificações | Sim | Sim | Você liga as notificações |
| Saúde | Apple Health, só leitura | Health Connect, só leitura | Você o adiciona como fonte |
| Rede local | Sim | Não é pedida | Um computador na sua rede encontra o seu celular para vincular |
| Face ID, impressão digital ou PIN | Face ID ou Touch ID, senão o código | Impressão digital ou PIN | Você mostra a chave de recuperação, ou abre o Veloq com o Bloqueio do app ligado. Nada é pedido num celular sem bloqueio |

Um iPhone recente também pode exigir Face ID para qualquer app a partir da Tela de Início. Esse é o bloqueio do próprio celular e é separado do [Bloqueio do app](../../../backup-and-privacy/app-lock/) do Veloq.

## intervals.icu

Esta é a permissão na sua conta do intervals.icu, não no celular. Entrar com OAuth pede acesso de leitura a atividades, bem-estar, calendário e ajustes, e nada além.

| Permissão | Quando é pedida | Para que serve |
|---|---|---|
| Escrita de atividades | Sua primeira gravação, ou a chave abaixo | Enviar uma gravação e mandar pareamentos |
| Escrita no calendário | Ligar **{{label planExchange.switch}}** | Mandar as suas próprias entradas de plano e mudanças |

As duas são pedidas juntas, em uma só página, pelo toque da própria chave. Recusar a escrita no calendário deixa a chave desligada. Recusar a escrita de atividades manda as entradas e mantém os pareamentos no Veloq. Uma chave de API pessoal já tem as duas e não mostra página. Veja [trocar planos](../../../sources/exchanging-plans/).

## Localização

A gravação usa para desenhar o seu trajeto, e os mapas usam para mostrar onde você está. No iPhone, **Sempre** é opcional e pedida uma vez, depois que uma atividade iniciada por uma superfície de início rápido está rodando. Se você recusar, toda atividade iniciada no app ainda grava com a permissão Durante o Uso.

O Android não tem localização em segundo plano no Veloq. Uma gravação é um serviço em primeiro plano que mostra uma notificação enquanto a atividade está ligada, e roda só com a permissão em primeiro plano.

## Bluetooth

O Veloq se conecta a sensores de frequência cardíaca, potência e cadência. No Android 12 e posteriores, a busca não precisa de permissão de localização. No Android 11 e anteriores, o Veloq usa as permissões de Bluetooth mais antigas, que ele declara só para essas versões, e valem as regras do próprio Android para elas. Um celular sem hardware Bluetooth ainda roda o Veloq, e a tela de sensores avisa isso.

## Câmera

Para dois códigos: o QR code de uma senha de app do Nextcloud, quando você configura um backup WebDAV, e o código de um computador quando você vincula um. Ela não grava som.

## Saúde

No iPhone o Veloq lê treinos do Apple Health, com seus trajetos, frequência cardíaca, potência, cadência, velocidade e distância, e, com o bem-estar ligado, frequência cardíaca de repouso, variabilidade da frequência cardíaca, sono, peso e passos. No Android, o Health Connect dá o mesmo pelas permissões de leitura que o Veloq declara: exercício e seus trajetos, frequência cardíaca, potência, velocidade, distância, altimetria ganha, frequência cardíaca de repouso, variabilidade da frequência cardíaca, sono, peso e o histórico mais antigo. O Veloq pede para ler de qualquer um dos dois e não declara nenhuma escrita.

## O que o Veloq pede que o Android não tenha

O Veloq bloqueia as permissões de gravar áudio, desenhar sobre outros apps e ler e escrever no armazenamento compartilhado. O seletor de arquivos do próprio celular é o que deixa o Veloq ler um arquivo que você escolhe.

## Rede local e a chave de recuperação

Um computador na mesma rede encontra o seu celular pela rede local, e o iOS pergunta antes. A chave de recuperação é mostrada depois que o bloqueio do próprio celular confirma que é você, onde há um bloqueio definido.
