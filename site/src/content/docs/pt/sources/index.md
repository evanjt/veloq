---
title: Fontes
description: De onde vêm as suas atividades e números do dia, e o que o Veloq faz quando duas fontes têm a mesma coisa.
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

O Veloq guarda a sua biblioteca no celular. O que a enche é uma **fonte**: uma conta do intervals.icu, uma chave da Garmin, arquivos de atividade que você importa, atividades que você grava no celular, um relógio no cabo, ou o armazenamento de saúde do próprio celular. Você pode ter várias ao mesmo tempo.

Suas fontes aparecem na página da sua conta em **{{label sources.title}}**, e **{{label feed.emptyLibrary.addSource}}** ali adiciona mais uma. Escolher uma fonte abre a página dela.

{{gallery sources-screen held}}

## Cada fonte

- [Arquivos e exportações completas](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Um relógio Garmin no cabo](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Removendo uma fonte](removing-a-source/)

## O detalhe

Para quando você quiser saber qual valor vence e como cada fonte traz os dados.

- [Qual valor vence](advanced/which-figure-wins/), com a ordem das fontes de bem-estar
- [Como a sincronização funciona](advanced/how-sync-works/)
- [O que funciona sem o intervals.icu](advanced/without-intervals-icu/)
