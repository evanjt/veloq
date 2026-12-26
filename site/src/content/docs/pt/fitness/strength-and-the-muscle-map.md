---
title: Força e o mapa muscular
description: O que a aba Força mostra, como ler o mapa muscular, o equilíbrio e a progressão, e como corrigir uma série que o relógio errou.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Em **{{label insights.title}}**, a aba **{{label insights.strength}}** transforma as suas séries num retrato de para onde o trabalho está indo. Ela aparece quando a sua biblioteca tem sessões de força.

{{walk insights-strength}}

Escolha um período, de uma semana a seis meses. As séries vêm do arquivo de uma atividade de força (de um relógio, por exemplo) ou de uma sessão que você gravou no Veloq. Só contam as séries de trabalho. Descansos, aquecimentos e desaquecimentos não.

## O mapa muscular

Um corpo, de frente e de costas, sombreado por quanto trabalho cada um dos 15 grupos musculares fez. Quanto mais escuro, mais trabalho. Os tons são relativos ao seu músculo mais exigido no período, então o mapa mostra para onde o trabalho foi, não se foi suficiente.

Toque num músculo, ou segure e arraste pelo mapa, para lê-lo e ver quais exercícios o trabalham.

Os músculos que um exercício trabalha vêm de uma tabela própria do Veloq, por tipo de exercício. Um agachamento livre, por exemplo, conta como exercício de quadríceps. É uma referência, não um exame de imagem. O corpo desenhado segue o sexo do seu perfil.

## Séries ponderadas

Uma série conta inteira para o músculo principal que ela trabalha e meia para cada auxiliar. Um supino é uma série de peitoral e meia série para cada um de tríceps e ombros. Repetições e volume são divididos pela metade do mesmo jeito, então um levantamento nunca conta duas vezes.

## Equilíbrio

**{{label insights.strengthBalance.volumeSplit}}** põe um lado de um par contra o outro: quadríceps contra posteriores de coxa, peitoral contra parte superior das costas, bíceps contra tríceps. Ele diz o quanto o volume está desigual: parecido, vale acompanhar, bem desviado ou **{{label insights.strengthBalance.oneSided}}**. Nunca diz que um lado é melhor. Se um par tem quase nenhuma série entre os dois lados, ele fica de fora em vez de ser julgado por ruído.

## Progressão

Seja qual for o período que você escolheu, a progressão olha as últimas quatro semanas. Ela compara a média das duas semanas mais recentes com as duas anteriores. Uma variação de 15 por cento ou mais aparece como alta ou queda.

## Um exercício

Toque num exercício para ver a sua melhor série, a sua repetição máxima (1RM) estimada, o seu melhor volume, a 1RM ao longo do tempo e todas as sessões. A 1RM é uma estimativa a partir de séries de uma a dez repetições, então uma série de vinte não entra na conta.

## Quando o relógio errou

Abra a atividade e depois **{{label activityDetail.tabs.exercises}}**. Selecione as séries com o nome errado, toque em **{{label strength.changeExercise}}** e escolha o certo. **{{label strength.revertCorrection}}** desfaz.

Num treino de musculação que você gravou no Veloq com um relógio gravando junto, uma série cujas repetições ou peso diferem do arquivo do relógio mostra os números do relógio embaixo. Toque neles para ficar com eles. Até lá, a série mantém o que você registrou.

## Equipamento

Se você grava sessões de força no Veloq, **{{label strength.equipment.title}}** (em Gravação, depois nas configurações de Força) guarda as suas barras, anilhas e pesos fixos. Durante a gravação, o Veloq então diz o que colocar de cada lado da barra.

## O detalhe

[Números de força](../advanced/strength-figures/) traz as contas, e os cartões do Insights estão em [A aba Insights](../insights/).
