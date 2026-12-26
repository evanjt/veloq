---
title: Deixar as telas com a sua cara
description: Quais blocos cada tela mostra, em que ordem e como mudar isso.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Nem todo mundo quer a mesma tela. Quem nada não precisa de uma faixa de potência, e quem corre não precisa de cadência em todo cartão do feed. A maioria das telas deixa você escolher o que mostrar.

## Editar telas

Abra Ajustes e depois **{{label layout.editScreens}}**. Escolha uma tela, ligue ou desligue os blocos dela e mova-os para cima ou para baixo. **{{label common.done}}** salva, **{{label common.cancel}}** deixa como estava e **{{label layout.reset}}** volta ao padrão.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Você também chega a ela pela própria tela: o menu de toque longo do cartão do feed, uma nota no fim dos gráficos dizendo quantos blocos estão escondidos, e as telas de seção, rota, forma física e atividade têm cada uma o seu caminho, o da atividade no menu do cabeçalho.

O que pode ser editado:

- Páginas de **seção** e de **rota**: os blocos delas. O bloco de desempenho de uma seção sempre aparece.
- **Forma física**: os blocos dela.
- **Atividade**: os gráficos sempre aparecem. As zonas e os cartões de estatísticas podem ser ligados ou desligados, mas a ordem deles não muda. Treze faixas de gráfico ficam desligadas até você escolher, e a ordem delas muda.
- **Cartão do feed**: distância, duração e altimetria. A duração sempre aparece.
- **Insights**: quais categorias aparecem. Elas podem ser escondidas, mas não reordenadas.

Uma categoria que carrega um esporte (recordes, tendências, rotas, tendências de eficiência, recordes antigos e mudanças de seção) abre uma página com uma seção Esportes. Ela tem um interruptor para cada família de esportes da sua biblioteca, todos ligados no começo. Desligar uma família tira as linhas dela daquela categoria e do widget de Insights. Uma biblioteca com uma só família não mostra interruptores.

## O cartão de resumo

O cartão no topo do feed tem uma página própria, **{{label settings.summaryCard}}**: mostrar ou não o cartão, mostrar ou não a linha dele e quais números ele traz. Veja [o feed](../the-feed/).
