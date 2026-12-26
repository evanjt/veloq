---
title: Encontrar uma atividade
description: Buscar pelo nome, filtrar por data, distância, duração, subida, esporte e rótulo, e o que fazer quando nada aparece.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Toque no campo de busca no topo do feed: ele abre os filtros e aceita um nome. Os dois funcionam na biblioteca inteira do seu telefone, não só na parte que você já rolou.

{{walk tab-feed}}

## Busca

O campo procura no nome ou no esporte da atividade. Maiúsculas, acentos e espaços sobrando não importam, então digitar com maiúsculas ainda acha um nome em minúsculas. O esporte também conta: buscar o tipo de águas abertas acha as natações. Ao focar o campo, os filtros se abrem. Ao confirmar um nome, eles se fecham e o nome fica como um chip, e fechar a busca limpa o nome e fecha os filtros.

## Filtros

O painel fica fixo acima da lista enquanto está aberto.

{{walk feed-filter-panel}}

- **Chips de esporte**, como pedal, corrida, água, a pé e força.
- **Quatro botões**, Data, Distância, Duração e Subida, dois a dois no celular. Tocar em um mostra a barra dele embaixo e esconde qualquer outra, e tocar de novo a esconde. Um botão cujo filtro está ativo fica destacado. Cada barra tem duas alças: deixe as duas nas pontas e ela não filtra nada. A barra de data traz atalhos para os últimos 90 dias, este ano e o ano passado.
- **Subida** oferece a escolha entre Total e Por km (Por milha nas unidades imperiais) em uma só barra. Total é o ganho de altitude em metros. Por km divide a subida pela distância em quilômetros, então uma atividade com menos de um quilômetro, ou sem distância ou sem subida, não tem esse valor e fica de fora enquanto o filtro está ativo. Os dois podem ser definidos e se combinam. O botão não aparece quando nenhuma atividade da biblioteca tem subida, e a busca na sua conta do intervals.icu não é oferecida enquanto há uma faixa de subida definida.
- **Chips de rótulo**, os mais usados primeiro. Veja [editar uma atividade](../editing-an-activity/) para saber de onde vêm os rótulos.

Filtros de tipos diferentes se somam: uma corrida, e com mais de dez quilômetros, e do ano passado. Chips do mesmo tipo são alternativas: com dois esportes escolhidos, aparece um ou outro.

Com o painel fechado, cada filtro em vigor aparece como um chip que você pode remover, com a contagem do que combinou.

## Nada encontrado

O feed diz quais filtros estava usando e oferece **{{label common.clearFilters}}**.

## Quando o telefone não tem

Se a lista acabou e você digitou um nome ou definiu um intervalo de datas, aparece **{{label feed.remote.offer}}**. Ele consulta o intervals.icu, mostra o que encontrar sob um título próprio, e tocar em uma atividade baixa e abre. Isso exige uma conta do intervals.icu conectada. O intervals.icu limita quantas atividades uma busca por nome devolve, e o app avisa quando isso acontece.

O mapa tem os próprios filtros, descritos em [o mapa](../the-map/).
