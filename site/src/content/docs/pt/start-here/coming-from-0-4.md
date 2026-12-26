---
title: Vindo da 0.4
description: O que muda ao atualizar da 0.4, o que continua funcionando como antes e onde cada mudança é explicada.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Atualizar mantém sua biblioteca no celular. O intervals.icu funciona como antes. As mudanças abaixo são as que vale conhecer.

## O que há de novo

- **Mais fontes.** Garmin, Apple Saúde ou Health Connect e seus próprios arquivos podem ficar ao lado do intervals.icu. [Fontes](../../sources/) explica como cada uma preenche a biblioteca. Remover uma mantém o que ela trouxe.
- **Qual fonte vem primeiro.** A ordem de bem-estar decide qual valor é usado quando duas fontes dão o mesmo dado. [Qual valor vence](../../sources/advanced/which-figure-wins/) explica a regra.
- **Forma como parte do condicionamento.** Em **{{label settings.display}}**, ajuste **{{label settings.formDisplay}}** para porcentagem, ou deixe em Auto para seguir o intervals.icu. [Fitness, fadiga e forma](../../fitness/fitness-fatigue-and-form/) explica os números.
- **Backups esperam por uma chave de recuperação.** Salve uma vez e os backups diários continuam. [Chave de recuperação](../../backup-and-privacy/recovery-key/) mostra como.

{{walk settings-display}}

## O que mudou

- A elevação vem só do que o dispositivo gravou. Perfis, inclinações e melhores marcas de subida podem aparecer diferentes.
- As contagens de passagens são refeitas na primeira abertura, e as seções podem mudar na próxima vez que a detecção rodar.
- Alguns números são calculados de outro jeito: ritmo limiar, velocidade média, zona de potência mais alta e períodos recentes.

## O que saiu

- A exportação em GPX ou GeoJSON de cada atividade.
- A busca por correspondências numa atividade.
