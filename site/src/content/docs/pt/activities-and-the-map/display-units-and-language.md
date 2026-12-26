---
title: Exibição, unidades e idioma
description: Claro e escuro, métrico e imperial, como a forma aparece, o seu esporte principal e os idiomas que o Veloq fala.
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** é a primeira linha em Aparência, nos Ajustes.

{{walk settings-display}}

## Tema

**Sistema**, **Claro** ou **Escuro**. Sistema acompanha o telefone.

## Unidades

**{{label settings.units}}**: Auto, Métrico ou Imperial. Auto segue o ajuste de unidades do intervals.icu quando você tem um. Caso contrário, segue o telefone e, onde o telefone não diz, a região: Estados Unidos, Libéria e Mianmar usam o imperial.

## Forma

**{{label settings.formDisplay}}** escolhe como a forma é escrita: Auto, como número absoluto ou como porcentagem. A forma vem do intervals.icu, então a linha só aparece quando uma fonte ligada traz a condição física. Uma biblioteca sem nenhuma dessas fontes não a mostra.

## Esporte principal

**{{label settings.primarySport}}**: ciclismo, corrida ou natação. O esporte que o Veloq trata como o seu.

## Idioma

**{{label settings.language}}** lista dinamarquês, alemão (Alemanha e Suíça), inglês (Austrália, Reino Unido e Estados Unidos), espanhol (Espanha e América Latina), francês, italiano, japonês, holandês, polonês, português (Portugal e Brasil) e chinês simplificado, além de **Sistema**, que acompanha o telefone. São dezessete no total, contando cada versão regional. O inglês australiano e o alemão suíço são escritos com sotaque local de propósito.

## Ler do seu jeito

O texto acompanha o tamanho que você definiu no telefone. As grades de números, os rótulos dos gráficos e a barra de abas param de crescer em 1,3 vez para continuarem legíveis e no lugar. Depois disso, as grades perdem uma coluna e, a partir de duas vezes o tamanho, passam para uma só. Os botões têm pelo menos 44 pontos no iPhone e 48 no Android. A opção de reduzir movimento é respeitada, inclusive nos mapas. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Os gráficos leem seus pontos em voz alta para o leitor de tela, e **Mostrar dados** apresenta qualquer gráfico como tabela. Os pontos agrupados no mapa são anunciados com a contagem.

Em um tablet ou em um celular dobrável aberto, as páginas de mapa colocam a folha ao lado do mapa e, no iOS, essas janelas giram com o aparelho. Os celulares ficam em pé, exceto um gráfico em tela cheia.
