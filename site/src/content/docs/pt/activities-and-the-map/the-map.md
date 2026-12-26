---
title: O mapa
description: Todas as atividades em um só mapa, seus filtros e camadas, o que um toque faz e o que passa por um ponto.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

A aba **{{label navigation.map}}** mostra todas as suas atividades em um só mapa.

{{walk tab-map}}

## O que você vê

Cada atividade é um ponto na cor do esporte dela, então um circuito de corrida e um de pedal parecem diferentes. Pontos próximos se agrupam em um só, com uma contagem. Um ponto desbota com a idade, da cor cheia para um recente até cerca de um terço para um de um ano ou mais. Aproxime até mais ou menos a largura de uma cidade e os trajetos são desenhados. O mapa abre em todo o período e onde você o deixou.

## Filtros

A folha na parte de baixo tem duas alturas. Abaixada, mostra chips de esporte com contagens, o período e uma linha de contagem. Levantada, com **{{label mapScreen.showFilters}}**, ganha uma busca por nome e controles deslizantes de data, distância, duração e subida. Um controle só move o filtro quando você solta a alça. **{{label mapScreen.applyFilterToHeatmap}}** define se o filtro também reduz o mapa de calor. Ligado, o mapa de calor mostra só as atividades que o filtro mantém. Desligado, o mapa de calor mostra a biblioteca inteira enquanto os pontos e trajetos ainda seguem o filtro. O interruptor fica esmaecido, com o motivo, enquanto o mapa de calor está desligado nos Ajustes ou escondido em **{{label maps.layers}}**.

Com a correspondência de rotas ligada e uma rota ou seção na biblioteca, a linha do período termina com **{{label settings.routesAndSections}}**, que abre a lista de Rotas.

- **Período:** todo o tempo, este ano, seis meses, três meses, um mês, uma semana.
- **Data:** um intervalo de dias à sua escolha, que o botão de período passa a nomear. Escolher um período de novo o substitui.
- **Distância e duração:** uma ponta baixa e uma alta, cobrindo da menor à maior dos esportes escolhidos. A distância fica em milhas em um ajuste imperial.
- **Subida:** o botão Subida oferece Total e Por km (Por milha nas unidades imperiais) em uma só barra, como no feed, e os dois se combinam. Uma atividade sem subida, ou com menos de um quilômetro no Por km, fica de fora enquanto a barra está definida. A folha abaixada nomeia uma subida definida e a limpa junto com os outros filtros escondidos. O botão não aparece quando nenhuma atividade tem subida.
- **Nome:** no máximo cinco resultados. Escolha um e o mapa vai até ele e abre o balão dele.

A linha de contagem aparece como "40 atividades · 38 no mapa". Toque nela para ver quantas não têm GPS e quantas ainda estão sendo baixadas. <!-- figure: an example of the count line, not a stored figure -->

## Camadas

**{{label maps.layers}}** abre com Claro, Escuro e Satélite lado a lado, e um toque define o estilo de mapa que você quer. O satélite fica esmaecido offline. Abaixo disso, liga ou desliga o terreno em 3D, Atividades, Seções, Mapa de calor e Rotas, cada um com uma legenda do que as cores significam. Também reúne **{{label maps.fitAll}}**. As rotas começam desligadas. Atividades, mapa de calor e rotas são lembrados entre uma visita e outra. Seções e 3D não.

{{walk map-layers}}

As seções se ligam sozinhas quando você aproxima bastante e se desligam quando você afasta, até você mexer nelas. Elas precisam da correspondência de rotas ligada.

Os outros botões redondos levam uma vez até onde você está e endireitam um mapa girado. O terreno em 3D inclina o mapa que você está vendo.

## Tocar no mapa

- Um grupo aproxima até o que ele guarda.
- Pontos no mesmo lugar se abrem em leque.
- Uma atividade, uma seção ou uma rota abre um balão. Quando várias seções estão sob o toque, o app pergunta qual.

## O que passa por um ponto

Com o mapa de calor ligado, toque em mapa vazio quando estiver perto o bastante para os trajetos serem desenhados, e o Veloq lista quem já passou ali. A folha tem o título **{{label mapScreen.underPoint}}** e agrupa as atividades por rota, por seção e "fora de uma rota". Com dois tipos de grupo, um filtro escolhe um. Escolha um grupo e os trajetos dele são desenhados, e uma seta abre a rota ou a seção.

A folha lista no máximo 500 atividades e desenha no máximo 100 trajetos, e diz "de" quando desenhou menos do que achou. O lugar do toque vale por uma pequena distância ao redor, então um toque ao lado da estrada ainda encontra a estrada. <!-- figure: the limits in persistence/under_point.rs -->

## O mapa de calor

Ligue-o pelas camadas, ou desligue-o e apague os blocos dele em Ajustes, Mapas. Ele é desenhado no seu telefone a partir dos seus próprios trajetos. Como isso funciona, e o que as cores significam, está em [o mapa de calor](../../maps-and-charts/advanced/the-heatmap/). Estilos de mapa, satélite e 3D estão em [estilos de mapa e cobertura de satélite](../../maps-and-charts/advanced/map-styles-and-satellite/) e [terreno em 3D](../../maps-and-charts/advanced/terrain-3d/). Os mapas que você já viu ficam guardados para uso offline: [mapas offline](../../maps-and-charts/advanced/offline-maps/).
