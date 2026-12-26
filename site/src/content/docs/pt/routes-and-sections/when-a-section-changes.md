---
title: Quando uma seção ou rota muda
description: Por que uma linha se move, se divide, se junta ou vai embora, por que isso pode levar algumas atividades e como ler o que mudou.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

As suas seções não são desenhadas uma vez e esquecidas. Cada nova atividade é mais uma prova, e de vez em quando a prova diz que uma linha foi desenhada um pouco errada. O Veloq a redesenha e anota o porquê.

## O que faz uma seção mudar

- **Uma linha se move.** As novas atividades passam um pouco ao lado da linha antiga, então a linha é desenhada de novo por cima delas. A seção é a mesma seção num chão um pouco diferente.
- **Uma seção se divide.** Um corte mais longo só é um redesenho enquanto mantém as atividades da seção. Quando ele deixaria de fora mais de {{fact sections.splitShedPercent}} por cento delas, é outro chão e se separa como uma seção própria.
- **Duas seções se juntam.** Duas linhas acabam sendo um só pedaço de chão. Uma assume e a outra é aposentada dentro dela. Uma seção muito mais curta nunca assume o chão de uma muito mais longa.
- **Uma seção vai embora.** O chão deixa de ser encontrado, então a seção é dissolvida.

Você também pode mudar uma seção por conta própria, e isso também fica no histórico dela. [Corrigindo uma seção](../fixing-a-section/) trata disso.

## Por que leva várias atividades

Uma atividade esquisita não deveria redesenhar as suas seções. Uma linha que se desloca até {{fact sections.sidewaysWaitMetres}} metros para o lado, com as pontas se movendo menos de {{fact sections.endWaitMetres}} metros, é redesenhada na hora. Qualquer coisa maior espera até {{fact sections.changeConfirmations}} atividades seguidas pedirem. Uma seção que deixa de ser encontrada só é dissolvida depois da mesma sequência.

Então uma mudança aparece algumas atividades depois do primeiro sinal dela. Sincronize uma biblioteca de uma vez só e ela termina com as mesmas linhas de uma sincronizada atividade por atividade.

## Onde uma mudança aparece

Abra uma atividade e toque na aba **{{label activityDetail.tabs.sections}}**. Uma seção cuja linha mudou em torno daquela atividade diz isso numa linha sob a sua fileira. Uma seção sem fileira na atividade lista a sua mudança no cartão **{{label sectionHistory.changesTitle}}** abaixo da lista.

Toque numa mudança para abrir o **{{label sectionHistory.title}}** da seção. A entrada de onde você veio fica marcada, e a página rola até ela. Você chega à mesma página pelo menu de uma seção.

{{walk activity-section-change}}

Uma atividade estava por perto de uma mudança. Ela não a causou, então a linha diz o que aconteceu com a seção, e não quem fez.

## Ler o antes e o depois, e fixar uma linha

Cada entrada diz o que mudou e, quando consegue, por quê: as pontas agora ficam onde a maioria das suas atividades dá meia-volta, ou um trecho caiu porque poucas atividades passam por ele. Abaixo, ficam listadas as atividades que vieram depois da mudança.

Uma entrada de novo corte tem um botão **{{label sectionHistory.beforeAndAfter}}**. Ele desenha a linha antiga e a nova sozinhas no mapa, para você ver onde elas se separam. Uma entrada com uma linha só tem **{{label sectionHistory.showOnMap}}** no lugar.

Um novo corte pode mexer no recorde. Quando o melhor tempo antigo foi feito sobre uma extensão diferente, o recorde é calculado de novo para o início e o fim atuais da seção, e a entrada diz isso. Sequências de redesenhos minúsculos que não moveram nada são dobradas numa só linha esmaecida, como [Lendo uma seção](../reading-a-section/) descreve.

**O que uma fixação segura.** O histórico guarda versões gravadas da linha. **{{label sectionHistory.revert}}** põe uma de volta e pergunta antes. A seção fica então fixada nessa linha, e a detecção a deixa ali até você tocar em **{{label sectionHistory.unpin}}**. Soltar também fica registrado no histórico, e a detecção volta a desenhar a linha a partir daí.

{{walk section-history}}

## Para onde as seções vão quando vão embora

Uma seção que se juntou a outra ou foi dissolvida não é apagada. A página dela abre no histórico, que diz o que foi feito dela. Uma seção juntada aponta para a que a assumiu, e uma seção com uma linha gravada pode ser restaurada. Quando o chão volta a se formar dentro de {{fact sections.returnArrivals}} chegadas depois de uma seção ir embora, ela volta como a mesma seção, com o nome e o histórico dela.

As seções que uma atualização do app substituiu também ficam guardadas. Elas aparecem em **{{label sectionHistory.seeRetired}}**, nas configurações de rotas e seções, e restaurar uma a põe de volta como estava.

{{walk settings-routes-and-sections}}

## Rotas

Uma rota é um grupo de atividades inteiras, então as mudanças dela são sobre quem está nela. O histórico diz quando uma atividade entrou ou saiu, quando a rota absorveu outra rota ou se juntou a uma, quando uma rota se separou dela, quando a atividade de referência dela mudou e quando ela foi dissolvida. Uma atividade que entra mostra o quanto coincidiu. [Como as rotas são reconhecidas](../advanced/how-routes-are-matched/) tem a regra.

Uma rota que se juntou a outra guarda o histórico, e a página dela aponta para a rota que a absorveu. Abra o histórico de uma rota pela página dela, do mesmo jeito que para uma seção.
