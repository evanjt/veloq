---
title: Curvas e melhores esforços
description: As curvas de potência e ritmo na página Desempenho, e a tela de melhores esforços que lista os seus recordes.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

A página {{label fitnessScreen.places.performance}} responde "qual é o meu melhor?", para todas as durações de esforço ao mesmo tempo.

{{walk tab-fitness}}

## A curva

Escolha um esporte e um período. A **{{label stats.powerCurve}}** (ciclismo) desenha a sua melhor potência para cada duração, de alguns segundos até umas duas horas, ao longo da base. Esforços curtos ficam à esquerda e longos à direita, então um bom velocista e um bom especialista em contrarrelógio têm linhas de formatos diferentes. Mude para watts por quilo se o Veloq souber o seu peso.

A corrida tem uma **{{label stats.paceCurve}}** do mesmo jeito, com distância no lugar da duração, e a natação tem a sua própria. Toque num ponto para abrir a atividade que o marcou.

Duas coisas ficam sobre a curva:

- Uma **linha de FTP** tracejada, rotulada "FTP setting". Ela lê o FTP das suas configurações de esporte no intervals.icu.
- Um **modelo**, com potência crítica (CP) e W' (D' na corrida). São modelos do intervals.icu, mostrados só onde ele fornece a curva. O Veloq não ajusta nenhum por conta própria, então uma curva calculada no seu celular mostra seus melhores resultados e nenhum modelo.

O gráfico avisa com clareza quando a curva foi calculada no seu celular a partir das suas próprias atividades.

**FTP estimado** (eFTP) é o valor que o intervals.icu forneceu, e fica em branco sem ele.

Na corrida, um botão de **ritmo ajustado pela inclinação** troca para a curva do intervals.icu. O Veloq não calcula uma própria, então sem intervals.icu não há nada para mostrar.

## Melhores esforços

Toque no troféu no topo da aba Condicionamento para abrir **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Escolha um período (de uma semana até todo o histórico) e você recebe um cartão para cada esporte:

- **Ciclismo:** de 5 segundos a 2 horas. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Corrida:** de 400 m até a maratona, incluindo a milha e a meia maratona. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Natação:** de 100 m a 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

O ciclismo mostra primeiro os watts, a corrida e a natação mostram primeiro o tempo. Uma linha abre a atividade que fez o recorde. Um esporte que a sua biblioteca nunca teve não ganha cartão: quem só corre vê só a corrida, e o ciclismo aparece quando uma atividade de ciclismo traz potência. Uma biblioteca sem nenhum deles mostra uma linha avisando.

Um melhor resultado que é novo desde a sua última visita fica marcado: o troféu brilha, o chip do período ganha destaque, o valor na linha brilha em dourado e a data assume a cor de recorde. Um leitor de tela diz "{{label common.newBest}}" nessa linha. Uma linha embaixo dos chips diz "{{label bestEffortsScreen.newSince_other}}" com os esportes que têm novidade, ou "{{label bestEffortsScreen.nothingNew}}". Um melhor resultado só é novo quando outra atividade passou a ocupá-lo, essa atividade começou até uma semana antes da sua última visita ou depois, e o valor supera o que você viu. Histórico mais antigo que chega ao celular depois não é marcado, e um recorde que sai da janela, um valor recalculado para cima ou uma janela que esvazia não diminuem o valor que você viu.

Um cartão experimental de **{{label bestEffortsScreen.climbingBests}}** pode ser ativado em recursos experimentais. Veja [recursos experimentais](../../data/advanced/experimental-features/).

## Na atividade

Uma atividade que guarda um recorde de um ano ou de todo o período, ou já guardou, o lista na primeira página, sob **{{label activityDetail.bestHeld.title}}**. Cada linha dá o ponto de controle e o valor, e depois diz se a atividade ainda o guarda. Um recorde que ela perdeu diz em que dia e por quê: superado, a atividade removida, a fonte dos dados trocada ou o recorde saiu do ano. Um recorde superado nomeia a atividade que o tomou e a abre. Um recorde que o Veloq viu já guardado não afirma dia de início.

## O detalhe

[Curvas de potência e ritmo](../advanced/power-and-pace-curves/) traz o ajuste, as janelas e o eFTP diário.
