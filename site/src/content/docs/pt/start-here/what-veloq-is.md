---
title: O que é o Veloq
description: O que o Veloq faz com suas atividades, o que guarda e onde guarda.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

O Veloq lê suas atividades e mostra tudo com mais detalhe do que o lugar de onde elas vieram. Ele desenha tudo no mapa, conta o tempo em cada zona e percebe as estradas e subidas a que você sempre volta. Carga, condicionamento, fadiga e forma vêm do intervals.icu, então sem uma conta no intervals.icu eles não aparecem.

Ele nasceu de uma ideia: os números são seus, e moram no seu celular.

## O que ele guarda

Tudo vai para uma **biblioteca**, um único arquivo de banco de dados dentro do armazenamento do próprio app. Atividades, bem-estar, seções, ajustes e as contas feitas sobre eles estão ali. Não existe conta Veloq nem servidor do Veloq guardando o seu treino. Duas peças pequenas ficam hospedadas: o relay que conclui o login no intervals.icu (ele guarda o segredo do app, não os seus dados) e os tokens de push que permitem que as notificações achem o seu celular.

Seções e rotas também são calculadas no celular, a partir dos trajetos que você já tem. Veja [rotas e seções](../../routes-and-sections/).

## De onde vêm as atividades

Uma biblioteca pode ser preenchida de mais de um lugar, e nenhum deles é obrigatório:

- **intervals.icu**, a fonte mais rica. O Veloq não é afiliado a ele. Ele traz o calendário planejado, o seu perfil e os números dele.
- **Uma chave Garmin**, para as atividades da Garmin sem precisar de conta no intervals.icu.
- **Arquivos** que você importa: FIT, GPX, TCX e exportações de contas inteiras.
- **Health Connect** ou **Apple Saúde**, onde o celular oferece.
- **Gravar** uma atividade no próprio Veloq.

A próxima página, [formas de entrar](../ways-in/), apresenta as opções.

## O que ele exige

O Veloq roda no Android {{fact os.androidMin}} ou mais novo, e no iOS {{fact os.iosMin}} ou mais novo.

## O que ler a seguir

Se quiser espiar antes de pular, experimente [a demo](../the-demo/). Se já sabe o que quer, vá para [formas de entrar](../ways-in/).
