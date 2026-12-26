---
title: Uma primeira volta
description: As cinco abas, o que há em cada uma e onde ficam os ajustes.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Por qual caminho você entrou não importa: você cai nas mesmas cinco abas na parte de baixo. Veja o que tem em cada uma. Você não precisa de guia, mas isso poupa uns toques.

## {{label navigation.feed}}

{{walk tab-feed}}

Suas atividades, da mais nova para a mais antiga, cada uma num cartão com o mapa, a distância, o tempo e uma barra mostrando quanto você passou em cada zona. Puxe para baixo para sincronizar, digite no campo de busca para achar uma pelo nome e abra os filtros para restringir por data, distância, duração, esporte ou etiqueta. Toque num cartão para abrir a atividade. Segure para ver um menu.

## {{label navigation.map}}

{{walk tab-map}}

Todas as atividades num só mapa. Os pontos se agrupam quando estão perto uns dos outros, e os trajetos aparecem conforme você dá zoom. É no mapa que mora o heatmap, e é nele que as seções aparecem assim que o Veloq acha algumas. Veja [mapas e gráficos](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Quatro páginas entre as quais você desliza: **Fitness** (condicionamento e fadiga ao longo do tempo), **Calendário**, **Desempenho** (seus melhores esforços em cada duração) e **Tendências**. Veja [ciência do fitness](../../fitness/). Uma biblioteca sem conta do intervals.icu nem fonte de bem-estar abre em **Calendário**, que não precisa de nenhum dos dois.

## {{label navigation.insights}}

{{walk tab-insights}}

Uma lista curta de coisas que vale a pena saber, escolhidas por regras que rodam no seu celular: um recorde novo numa seção, um marco de condicionamento, esta semana contra a passada. Há também listas das suas rotas e seções. Veja [rotas e seções](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

As linhas são agrupadas por finalidade: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** e **{{label settings.groupKeeps}}**, que reúne rotas e seções, backup, computadores vinculados e importação. Sua conta fica na primeira linha. Perto do fim, **{{label settings.appTour}}** repete um tour rápido pelo app, e **{{label settings.releaseNotes}}** mostra o que mudou.

## Para onde ir daqui

- Escolha uma seção que você pedala ou corre com frequência e abra a página dela.
- Ligue o [backup](../../data/) antes de precisar dele.
- Volte às [formas de entrar](../ways-in/) quando quiser adicionar uma fonte.
