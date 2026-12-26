---
title: O laboratório de detecção
description: Como um computador testa ajustes de seções e de agrupamento de rotas numa área de pedal antes de qualquer um deles ser mantido.
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---
O laboratório é onde você vê o que um ajuste de detecção faria antes de ele fazer. Mudar um ajuste de verdade significa que o celular analisa a biblioteca inteira de novo. O laboratório roda a mesma detecção numa área de pedal e desenha o resultado ao lado do que você tem agora.

{{walk connect-detection-lab}}

## O que ele mostra

**{{label connectPage.detectionLab.mode}}** escolhe o que é testado: os ajustes de seção ou **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** lista os lugares onde você mais pedala, cada um com nome e visitas, e o primeiro vem escolhido até você escolher outro. **{{label connectPage.detectionLab.values}}** são controles deslizantes sobre as faixas em que o motor foi testado, começando nos valores que o celular tem agora.

No modo de seções, o mapa desenha as seções que o celular tem agora e o que os novos valores mudariam. A legenda nomeia as três coisas que você lê pelas cores: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** e **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** lista cada seção e o que muda nela, ou diz **{{label connectPage.detectionLab.noChanges}}**

No modo de agrupamento, a página conta as rotas: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Como um teste roda

Soltar um controle deslizante inicia uma execução no celular, e a página mostra o progresso. O celular tem um único espaço para a execução de seções, e a tela de prévia dele usa o mesmo. Então soltar um controle durante uma execução cancela essa execução e começa outra, e uma resposta que chega da execução anterior é descartada, para o mapa nunca desenhar uma mistura das duas.

Se o celular está rodando uma prévia própria, o laboratório diz **{{label connectPage.detectionLab.busy}}** Se ele está segurando a detecção enquanto outro trabalho termina, diz **{{label connectPage.detectionLab.held}}** e uma prévia que não terminou informa a hora em que pode rodar de novo.

O laboratório não compara nada sozinho. O motor monta a lista de antes e a de depois, e diz qual seção corresponde a qual, então o laboratório e a prévia do próprio celular concordam.

Um valor digitado que o motor recusaria não é testado, e o laboratório mantém o que o celular tem.

## Manter ou sair

**{{label settings.previewKeep}}** aplica os valores no celular, depois de uma confirmação que diz o que isso custa: **{{label settings.previewKeepWarning}}** Para o agrupamento, ela diz **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** descarta os valores. Sair da página com valores testados pergunta antes, e os valores não são mantidos.

O que os valores significam, e o que cada um faz com as seções, está em [Ajustes](../../../routes-and-sections/advanced/tuning/). O mesmo teste roda no celular em Configurações, na prévia de seções.
