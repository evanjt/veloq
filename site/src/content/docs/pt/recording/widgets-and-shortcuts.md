---
title: Widgets e atalhos
description: Os widgets da tela inicial, o quão atualizados eles ficam e as formas de abrir o Veloq pronto para gravar, de fora do app.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

O Veloq tem cinco widgets para a tela inicial e algumas formas de abrir o app pronto para gravar. Tudo isso fica no celular, sem nada enviado a um servidor.

## Os widgets

- **Resumo**: um número principal, como ele mudou nos dias do gráfico, e um gráfico só do principal com seus dois limites impressos. Tamanhos maiores somam forma, seus números de apoio e um botão de gravar. Veja abaixo.
- **Última atividade**: a última atividade, como ela se saiu na rota e os recordes.
- **Insights**: seus principais insights, e você escolhe quais tipos.
- **Força**: um diagrama do corpo dos últimos trinta dias.
- **Plano**: o que está planejado para hoje e, num widget médio, os dois dias seguintes também. Veja abaixo.

No Android todo widget muda de tamanho, e Resumo e Insights têm uma tela de configuração onde você escolhe até quatro números de apoio. A tela de configuração do Resumo também traz a escolha da linha de fadiga. No iPhone os widgets ficam só na tela inicial, não na tela de bloqueio. Escolher os números, ou os tipos de insight, exige o iOS 17, e um iPhone mais antigo mostra um conjunto fixo.

### O que o Resumo mostra

Todo tamanho segue a mesma ordem: o nome, um número grande, a mudança em palavras e depois o gráfico.

- **Pequeno**: o número principal e sua mudança, como "+6" sobre "30 dias", e depois um gráfico dele. Onde a caixa é larga o bastante, a forma e sua zona ficam ao lado do principal.
- **Médio**: o principal, sua mudança e seu gráfico à esquerda. À direita ficam o número da fadiga, a forma com sua zona e seus números de apoio. Caixas baixas e texto grande eliminam os últimos números primeiro.
- **Grande**: o mesmo, com seis semanas de forma sobre suas zonas. A partir de 300 dp de altura, a fadiga também ganha um gráfico abaixo do principal.

A mudança cobre os dias que o gráfico mostra, e a legenda diz quantos são. Com menos histórico, ela diz o número real de dias.

O gráfico desenha só o principal. A linha da fadiga vem desligada por padrão, então ela não divide mais o gráfico. Para ligá-la, use **Mostrar linha de fadiga** nos ajustes do cartão de resumo no app, ou a opção na tela de configuração do próprio widget no Android e na tela de edição dele no iPhone. A fadiga ganha então um gráfico só dela, com nome, número e limites. Num widget pequeno ou médio, ela toma espaço dos últimos números de apoio. Quando a caixa é pequena demais para os dois, a fadiga fica só como número.

Sem uma fonte de condicionamento, o widget abre com o tempo da semana, depois as atividades e o peso da semana, e não desenha gráfico. A escolha do número principal na tela de configuração do próprio widget lista a semana ao lado de forma, condicionamento e VFC, e um widget definido para um deles o mantém.

A escala do gráfico não começa no zero. Ela vai do menor ao maior valor dos dias mostrados, arredondados para fora, e nunca é mais estreita que 10 pontos. Os dois limites são impressos, e não há preenchimento sob a linha. Um mês estável pode, por isso, parecer íngreme, então leia os limites e a mudança em palavras. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Os widgets atualizam a cada sincronização. O Android também os atualiza a cada seis horas quando tem rede e bateria sobrando, e onde você ligou a verificação Garmin em segundo plano, ela roda primeiro na mesma passada. O iPhone recarrega cerca de a cada quatro horas, mas quem decide quando é o iOS. Passado um dia sem atualização, a linha de idade fica âmbar nos dois. Sem login ou no demo, um widget mostra números de exemplo marcados como demo.

### O que o Plano mostra

O Plano é a sua semana na tela inicial, sem a rolagem. O pequeno mostra a primeira entrada de hoje, com a contagem de qualquer outra coisa planejada nesse dia. O médio mostra hoje, amanhã e depois de amanhã, uma linha para cada. Um dia sem nada diz isso, e as linhas mantêm o seu lugar de qualquer forma.

O widget guarda a próxima semana no celular e escolhe hoje pela data do próprio celular, então avança à meia-noite sem abrir o Veloq. Toque numa linha e o Plano abre nesse dia.

Corridas, sessões e o seu próprio tempo livre aparecem. Notas ficam de fora, e também uma marca de doença ou lesão que uma fonte conectada enviou, já que qualquer um pode olhar de relance para uma tela inicial. Sem nada planejado na próxima semana, ou quando o Veloq ainda não escreveu o plano, o widget pede que você abra o Veloq. Sair da conta ou apagar a biblioteca o limpa.

## Começar a gravar de fora

Cada uma destas abre o Veloq na tela de gravação com o esporte escolhido. Você ainda toca em iniciar. É de propósito, para que um toque no bolso não grave nada.

| | Android | iPhone |
|---|---|---|
| Segurar o ícone do app | Três esportes recentes | Três esportes recentes |
| Tile de Configurações rápidas | Sim | Não |
| Central de Controle, tela de bloqueio, Botão de Ação | Não | iOS 18 e posteriores |
| Siri, Spotlight, Atalhos | Não | "Iniciar uma atividade no Veloq", ou um esporte recente |
| Botão do widget | Resumo, médio e maiores | Resumo, médio e grande |

## Fora do app enquanto você grava

Uma gravação no Android tem uma notificação com o relógio, a distância, a velocidade média e o traçado da rota, e botões de pausar, volta e finalizar. Um iPhone tem uma Atividade ao Vivo e a Dynamic Island com o relógio, a distância, a velocidade e o traçado, e um botão de pausar no iOS 17 e posteriores. Um iPad não tem Atividades ao Vivo. [Notificações](../notifications/) lista o que mais o Veloq publica.
