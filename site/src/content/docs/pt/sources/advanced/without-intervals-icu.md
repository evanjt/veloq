---
title: O que funciona sem o intervals.icu
description: O que cada forma de entrar consegue fazer, e o que exige uma conta no intervals.icu.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Você não precisa de uma conta no intervals.icu para usar o Veloq. A biblioteca fica no celular, e uma chave Garmin, arquivos de atividade, atividades que você grava e o repositório de saúde do próprio celular podem abastecê-la. O que muda sem conta é o que a conta fazia por você.

## O que cada porta de entrada oferece

| | Abre páginas próprias | Notificações push | Atividades avisadas quando chegam | Escrever exige um escopo |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

A tabela é lida do código quando este site é montado.

Cada fonte que você tem é uma linha na página da conta. Uma chave Garmin sozinha fica assim, com as outras portas de entrada para adicionar:

{{gallery sources-list added-source}}

## Garmin e intervals.icu juntos

As duas podem ficar conectadas ao mesmo tempo, a partir da primeira tela com **{{label login.startBoth}}** ou depois, pelo conector da Garmin. A chave Garmin é adicionada ao lado do login do intervals.icu e nunca o substitui. De qual fonte cada tipo de número é tentado, em ordem, está em [qual valor vence](../which-figure-wins/).

Com as duas conectadas, o push do intervals.icu é o aviso, e a busca da Garmin preenche as atividades que ainda não chegaram. A primeira tela lista o que cada início traz.

## O que isso significa

- **Páginas.** Só os dois logins do intervals.icu têm um site próprio para onde mandar você. Uma chave Garmin, arquivos e o demo não têm.
- **Push.** As notificações push exigem um login OAuth, porque o servidor prova quem você é só com um token OAuth. Uma chave de API não consegue registrar uma.
- **Atividades avisadas.** Onde uma fonte entrega atividades em segundo plano, o próprio celular avisa quando chega uma nova. Isso é um push do intervals.icu, que um login OAuth tem e uma chave de API não, ou uma busca da Garmin. Não precisa de token.
- **Escrita.** Um login OAuth carrega escopos, então enviar uma atividade exige um escopo de escrita que você pode não ter concedido.

## Gravar sem conta

Uma atividade que você grava é guardada no celular, com qualquer login que você use. Ela só vai para o intervals.icu quando há uma credencial que consegue enviar, a permissão permite escrever e o envio automático está ligado. Do contrário, ela fica no dispositivo. Como os envios tentam de novo está em [como a sincronização funciona](../how-sync-works/).

## Números

Sem o intervals.icu, carga, condicionamento, fadiga, forma, taxa de aumento e eFTP ficam em branco. Veja [qual valor vence](../which-figure-wins/). Os cinco valores de autoavaliação (dor muscular, fadiga, estresse, humor e motivação) não têm outra fonte, então um dia não mostra nenhum deles. [De quem é o número](../../../fitness/whose-number-it-is/) lista o que uma biblioteca sem o intervals.icu ainda mostra.

## O que continua igual

Rotas e seções, o mapa e os gráficos são calculados no celular a partir das atividades da biblioteca, então não dependem de onde as atividades vieram.
