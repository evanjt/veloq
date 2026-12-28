---
title: Arquivos e exportações completas
description: Trazendo arquivos de atividade, pastas, arquivos compactados e a exportação completa de uma conta para o Veloq, e o que é ignorado.
sidebar:
  order: 1
translatedFrom: 5e586a16e1b3ce2e1c975c3f46b2c30e60c43704
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Arquivos são a única fonte que não precisa de conta. Você traz o que já tem, e o Veloq lê tudo para a biblioteca no celular.

## O que ele lê

**{{label importCollection.chooseFiles}}** aceita arquivos FIT, GPX e TCX, também compactados em gzip, e pacotes deles, numa só escolha. **{{label importCollection.chooseFolder}}** aceita uma pasta inteira. Arquivos que já estão na biblioteca são ignorados, então escolher a mesma pasta de novo adiciona só o que é novo.

{{walk settings-import}}

A tela fica nos Ajustes, no grupo **{{label settings.groupKeeps}}**, e abre como **{{label importCollection.title}}**. Um arquivo compartilhado com o Veloq a partir de outro app, ou aberto nele, segue o mesmo caminho. Arquivos copiados de um relógio Garmin no cabo também seguem o mesmo caminho: veja [Um relógio Garmin no cabo](../garmin-watch-cable/).

## Uma exportação completa da conta

Uma exportação de um serviço de conta traz suas atividades, e às vezes o seu bem-estar diário, num só arquivo. Peça ao serviço, na página de privacidade ou de dados dele. Ela chega por e-mail como um zip: salve o zip no celular e depois escolha aqui. Vários zips podem ser escolhidos de uma vez. **{{label importCollection.guideTitle}}**, na mesma tela, tem uma linha por serviço, **{{label importCollection.guideActivitiesTitle}}** e **{{label importCollection.guideDeviceTitle}}**, que diz onde pedir.

Antes de guardar qualquer coisa, a tela mostra o que encontrou: quantas atividades são novas, quantas correspondem a uma que você já tem e só preenchem o que falta, e as que não puderam ser lidas.

## O que ele não faz

Arquivos trazem atividades, e bem-estar quando a exportação tem. Não trazem calendário, valores de condicionamento nem alertas, já que nada alimenta a biblioteca depois da importação. Como cada fonte é classificada quando duas dão o mesmo valor está em [qual valor vence](../advanced/which-figure-wins/), e como os arquivos são lidos está em [arquivos que o Veloq lê e grava](../../data/advanced/file-formats/).
