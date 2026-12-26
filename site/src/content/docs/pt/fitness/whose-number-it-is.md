---
title: De quem é o número
description: Quando um valor é do intervals.icu e quando o Veloq calculou no seu celular, e o que você não recebe sem o intervals.icu.
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Números de treino valem tanto quanto a sua fonte, então o Veloq segue uma regra só, e ela explica quase tudo o que você vê na aba {{label navigation.fitness}}.

## A regra

Carga, intensidade, condicionamento, fadiga e forma vêm do intervals.icu, ou ficam em branco. O Veloq não calcula nada disso no celular. Uma atividade que o intervals.icu não tem fica sem carga, e o Veloq não mostra valor para ela em vez de mostrar um zero.

{{walk tab-fitness}}

| Sua biblioteca | Carga e intensidade | Condicionamento, fadiga e forma | Tempo em zonas | Curvas |
| --- | --- | --- | --- | --- |
| Só intervals.icu | do intervals.icu | do intervals.icu | do intervals.icu | do intervals.icu |
| intervals.icu e outras fontes | do intervals.icu onde ele tem a atividade, nenhuma para o resto | do intervals.icu | do intervals.icu onde ele tem a atividade, do Veloq para o resto | do intervals.icu, com os melhores das outras atividades por cima |
| Sem intervals.icu | nenhuma | nenhum | do Veloq, contra as zonas que você ou uma fonte definiu | do Veloq, no celular |

Se o intervals.icu tem uma atividade, os valores dele para ela sempre vencem. O Veloq nunca os contraria.

O Veloq só conta por conta própria o tempo em cada zona onde uma fonte forneceu as zonas e, para potência, o FTP. Sem isso, uma atividade não mostra tempos de zona.

## O que você não recebe sem o intervals.icu

O Veloq não calcula tudo o que o intervals.icu calcula. Sem intervals.icu na sua biblioteca, estes itens faltam, e o app os deixa de fora em vez de chutar:

- carga, intensidade, potência normalizada, eficiência e desacoplamento de uma atividade
- condicionamento, fadiga, forma e taxa de aumento
- a curva de ritmo ajustado pela inclinação, e o canal de ritmo ajustado numa corrida
- balanço de W', TRIMP, strain, recuperação da frequência cardíaca e clima
- todo modelo de potência, incluindo potência crítica e W′
- uma pontuação de sono do Apple Health ou do Health Connect, já que nenhum dos dois fornece
- dor muscular, fadiga, estresse, humor e motivação

Nada disso impede você de usar a aba. Totais, calendário, curvas, melhores esforços e bem-estar continuam lá.

## Onde fica técnico

[Como o tempo em zonas é contado](../advanced/how-a-ride-is-scored/) e [Qual valor vence](../../sources/advanced/which-figure-wins/) trazem a conta e a ordem das fontes.
