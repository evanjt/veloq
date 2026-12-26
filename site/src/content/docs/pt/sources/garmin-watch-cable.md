---
title: Um relógio Garmin no cabo
description: Ler atividades direto de um relógio Garmin ligado a um celular Android, o que cada mensagem significa e o que ele não faz.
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

Um relógio Garmin pode passar seus arquivos de atividade ao celular pelo cabo de carga. O Veloq os lê, guarda os que faltam na sua biblioteca e faz isso sem que o relógio sincronize antes com nada. Serve para o treino que nunca chegou ao Garmin Connect e para uma viagem sem sinal.

## O que você precisa

- um celular Android e o cabo que veio com o relógio, com um adaptador se o celular tiver outra porta
- um relógio Garmin no modo USB **celular** ou **MTP**, não armazenamento em massa
- o recurso ligado: abra **{{label experimental.title}}** no grupo **{{label about.developer}}** dos Ajustes e ligue **{{label experimental.usbWatch.title}}**

Sem conta nenhuma, a primeira tela tem uma linha, **{{label login.startWatch}}**, que traz as atividades do relógio pelo cabo. {{label login.watchBrings}}

É uma prévia, então fica desligado até você ligar. Com ele desligado e um relógio Garmin ligado, o painel de notificações o oferece uma vez, e um toque o liga e abre a tela do relógio. Essa oferta lê só a lista de dispositivos conectados do celular e mais nada.

## Lendo o relógio

Ligue o relógio. Uma marca de relógio aparece na barra de título enquanto ele está no cabo, e ela abre a tela do relógio, chamada **{{label watchImport.title}}**.

{{walk watch-import}}

Na primeira vez, salve a atividade no relógio e deixe-o sincronizar antes, depois toque em **{{label watchImport.action.connect}}**. O Android pergunta se o Veloq pode usar o dispositivo. O Veloq então lê a lista de arquivos do relógio, separa os que a biblioteca já tem e mostra o resto em **{{label watchImport.listTitle}}**. Escolha alguns ou leve todos, e o Veloq os copia e importa como qualquer outro arquivo.

Um relógio pode levar até {{fact watch.gettingReadySeconds}} segundos para ficar pronto, então dê um minuto a ele antes de mexer em tudo.

Uma leitura continua se você sair da tela ou fechar o Veloq. Os arquivos já copiados ficam, então um cabo puxado no meio custa só o arquivo em andamento e mais nada. **{{label watchImport.action.cancel}}** para depois do arquivo atual.

## O que cada mensagem significa

| A tela diz | O que significa | O que fazer |
|---|---|---|
| {{label watchImport.line.absent}} | Nada no cabo que o celular reconheça. | Confira se o cabo leva dados, não só carga. |
| {{label watchImport.line.preparing}} | O relógio está se abrindo para o celular. | Espere. |
| {{label watchImport.line.preparingSlow}} | Ele não respondeu a tempo. | Faça o que diz: religue o cabo e confira o modo USB do relógio. |
| {{label watchImport.line.needsTap}} | O Android ainda não deixou o Veloq entrar. | Toque em {{label watchImport.action.connect}} e aceite. |
| {{label watchImport.line.busy}} | O relógio está usando o próprio armazenamento, por exemplo salvando uma atividade. | Espere e tente de novo. |
| {{label watchImport.line.ready}} | Tudo está no lugar. | Toque em {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | Os arquivos que você pediu já foram copiados. | Desligue o cabo ou leia de novo. |
| {{label watchImport.line.stalled}} | O relógio ficou mudo no meio da leitura. | Religue o cabo e tente mais uma vez. |
| {{label watchImport.line.unsupported}} | O Veloq não conseguiu falar com este relógio. | Ponha o modo USB dele em celular ou MTP. |
| {{label watchImport.line.off}} | Duas falhas seguidas, então o recurso se desligou sozinho. | Toque em {{label watchImport.action.turnOn}} quando quiser tentar de novo. |

## Segurança

O Veloq só lê do seu relógio. Não escreve nada nele nem apaga nada dele.

Qualquer conexão USB com um relógio ainda pode reiniciá-lo ou encerrar uma gravação em andamento, seja o que for que esteja na outra ponta. Salve a atividade e sincronize o relógio antes de ligá-lo.

## O que ele não faz

- Não funciona no iPhone.
- Não alcança um relógio que o celular enxerga como uma unidade. Ponha o relógio no modo celular ou MTP.
- Lê atividades. O sono e a variabilidade da frequência cardíaca podem já ter saído do relógio, então vêm da sua chave da Garmin ou de outra fonte, não do cabo.

Uma atividade que o relógio guarda aparece na lista **{{label activity.places.title}}** dela como **{{label activity.places.watch.name}}**, em [dentro de uma atividade](../../activities-and-the-map/inside-an-activity/). As outras vias da Garmin estão em [Garmin](../garmin/).
