---
title: O feed
description: A lista de atividades da primeira aba, o cartão no topo dela e o que cada cartão traz.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

A aba **{{label navigation.feed}}** é onde o Veloq abre. Das mais novas para as mais antigas, até onde você sincronizou.

{{walk tab-feed}}

## A lista

Role e as atividades mais antigas vão carregando. Puxe para baixo e o Veloq sincroniza. O botão de gravar sai do caminho quando você rola para baixo e volta quando você rola para cima.

## O cartão de resumo

No topo fica um cartão com um número principal e uma linha pela qual você pode arrastar o dedo. O botãozinho no canto superior direito mostra o período, 1W, 1M, 3M, 6M ou 1Y. Toque nele para passar ao próximo, e depois de 1Y volta para 1W. Ele abre em 1M. Sob a linha do cartão ficam até quatro números menores. Toque em um e o gráfico dele abre. Quais números aparecem é você quem escolhe em **{{label settings.summaryCard}}**, nos Ajustes. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Se nenhuma das suas fontes traz variabilidade da frequência cardíaca, frequência cardíaca de repouso ou peso, esses números ficam de fora em vez de aparecerem vazios.

Uma biblioteca sem fonte de forma física não tem o que plotar, então o cartão abre com o tempo da semana, em horas e minutos, com a contagem de atividades da semana e o seu peso ao lado, e sem linha. Uma semana sem atividade mostra 0 min. Sem forma física e sem nada na biblioteca, o cartão fica escondido. Escolha um número principal em **{{label settings.summaryCard}}** e essa escolha vale.

## Um cartão

Cada atividade é um cartão:

- uma imagem do trajeto, ou nada quando não há GPS e aparece um cartão menor;
- o esporte, o nome e a data, e o nome da fonte quando ela não veio do intervals.icu;
- distância, tempo em movimento e altimetria. Um número que é zero fica de fora;
- uma barra do tempo que você passou em cada zona, até sete, por potência quando o esporte tem e por frequência cardíaca nos outros casos;
- ritmo médio primeiro para corrida, caminhada, trilha ou natação, depois carga, frequência cardíaca média e potência média.

Dois chips podem aparecer em um cartão. Um diz que você fez um recorde em uma rota, ou quão atrás do seu melhor você ficou. O outro diz que uma seção dela é um recorde ou uma melhora. Toque em qualquer um para abrir essa parte da atividade.

Um treino de força ganha um cartão dos músculos trabalhados no lugar do mapa. Um download que falhou avisa no cartão, com um botão para tentar de novo.

## Segurar um cartão

Segurar um cartão abre um menu: ver detalhes, compartilhar, editar os números do cartão, escolher um estilo de mapa só para aquela atividade, ligar o terreno em 3D e voltar tudo ao padrão. Compartilhar só aparece quando o intervals.icu trouxe a atividade, e o que se compartilha é o link dessa página.

## O primeiro uso

Com a biblioteca vazia, o feed diz o que está esperando: o primeiro download, um login, uma sincronização pausada ou que ainda não há nada. Cada um desses tem um botão para o próximo passo.

## O que o feed não tem

Não há calendário no feed. O treino planejado de hoje está na primeira página de Insights, e o calendário do ano está em Forma física. Também não há linha de totais, só uma contagem enquanto você filtra. Veja [encontrar uma atividade](../finding-an-activity/).
