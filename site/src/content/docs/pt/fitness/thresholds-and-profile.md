---
title: Limiares e perfil
description: De onde vêm o seu FTP, frequências cardíacas e zonas, de quem é o valor que vale e o que aparece quando ninguém forneceu um.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Suas atividades são avaliadas contra os seus limiares: a potência, a frequência cardíaca ou o ritmo que você consegue sustentar por cerca de uma hora. Acerte o aproximado e a sua carga, as zonas e a forma passam a fazer sentido.

O Veloq pega esses valores das suas fontes. Você não digita nada no Veloq. Abra **{{label thresholds.title}}** nas Configurações, em **{{label settings.groupCollects}}**, para ver cada valor e de onde veio. Você também chega lá por um cartão de limiar vazio em Tendências, e pela nota nas zonas de frequência cardíaca de uma atividade que pede a sua máxima.

{{walk settings-thresholds}}

Abra **{{label thresholds.changes.title}}** no topo da página para ver uma lista datada de cada mudança no seu FTP, na frequência cardíaca de limiar, na frequência cardíaca máxima e no ritmo de limiar, agrupada por esporte e com a mais recente primeiro. Uma mudança abre a atividade que a trouxe primeiro. Quando algumas atividades não foram baixadas, a lista avisa que mudanças anteriores podem estar faltando.

A primeira atividade avaliada contra um FTP, uma frequência cardíaca de limiar ou uma frequência cardíaca máxima que mudou diz isso sob **{{label activity.places.changes.scored.title}}** na sua folha **{{label activity.places.title}}**. Ela dá o valor e o anterior, e nada mais.

## O que tem nela

- **{{label thresholds.profileHeading}}:** nome, sexo, data de nascimento, peso e frequência cardíaca de repouso.
- **Dias de condicionamento e fadiga,** do intervals.icu quando ele os tem. [Lendo condicionamento, fadiga e forma](../fitness-fatigue-and-form/) explica o que eles fazem.
- **Para ciclismo, corrida e natação:** FTP, frequência cardíaca de limiar, frequência cardíaca máxima e ritmo de limiar.
- **Limites das zonas** de potência, frequência cardíaca e ritmo.

Cada linha mostra o seu valor, com uma linha embaixo que nomeia a fonte, como {{label thresholds.profileSource.intervals}}. Um valor que outra fonte também fornece aparece listado ao lado do primeiro.

## Mudando um valor

Mude na origem, como o intervals.icu ou o Garmin. O Veloq lê o novo valor na próxima sincronização.

## De quem é o valor que vale

Para uma atividade num dado dia, o Veloq usa o primeiro destes que tiver:

1. Uma fonte, em ordem: intervals.icu, Garmin, arquivos de atividade, o celular, Health Connect, Apple Health. [Qual valor vence](../../sources/advanced/which-figure-wins/) diz como mudar a ordem.
2. Para frequência cardíaca de repouso e peso, o dia de bem-estar mais recente.

## Quando ninguém forneceu

Sem nenhuma dessas, o valor fica em branco. O Veloq não estima um limiar a partir das suas atividades. Uma linha sem valor não mostra número nem linha de fonte.

O que um limiar dá é o tempo em zonas: o tempo de uma atividade em cada zona é contado contra as zonas calculadas a partir dele. A carga não vem de um limiar. Ela é do intervals.icu, então uma atividade que o intervals.icu não tem fica sem carga, em vez de mostrar uma carga chutada.

## Zonas

As zonas são calculadas a partir dos seus limiares por padrão: potência a partir do seu FTP, frequência cardíaca a partir da sua máxima, ritmo a partir do seu limiar. Os limites das zonas vêm das configurações de esporte no intervals.icu. Onde não há nenhum, o Veloq usa os seus padrões. Uma atividade que já traz as zonas do intervals.icu fica com elas.

[Limiares e zonas](../advanced/thresholds-and-zones/) traz os limites padrão e a ordem completa.
