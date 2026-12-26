---
title: intervals.icu
description: O que entrar com o intervals.icu traz, como ele se mantém atualizado, e OAuth contra chave de API.
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

O intervals.icu é a fonte com mais coisa dentro. O Veloq não tem conta própria nem servidor que guarde o seu treino: a entrada liga a biblioteca do seu celular à sua conta do intervals.icu, e as atividades são copiadas para o celular.

## O que ele traz

Atividades, bem-estar, condicionamento e forma, o calendário de treino, e o seu perfil e zonas. Condicionamento, fadiga, forma e eFTP são valores que o intervals.icu calcula, então ficam em branco sem ele. Atividades novas chegam quando o intervals.icu as envia, o que exige a entrada por OAuth.

## Duas formas de entrar

- **OAuth** é o jeito usual. Você entra na página do próprio intervals.icu, o Veloq pede acesso de leitura às suas atividades, bem-estar, calendário e ajustes, e pede acesso de escrita só quando a primeira gravação quiser enviar. A troca passa por um pequeno intermediário que guarda o segredo do app e nenhum dado seu. Ele permite que o intervals.icu envie alertas para o celular.
- **Uma chave de API** é uma chave que você copia dos ajustes do seu intervals.icu. O Veloq a confere com o intervals.icu antes de guardá-la. Ela não recebe alertas push.

Abra a fonte pela sua lista **{{label sources.title}}** para trocar de um jeito para o outro. Qual você usou aparece na página da fonte.

{{gallery source-detail intervals}}

## Quando você apaga uma atividade lá

Uma atividade que você apaga no intervals.icu some do celular na próxima sincronização, a menos que outra fonte também a tenha. O Veloq guarda uma entrada de histórico dela com nome, esporte, início, distância e o motivo de ela ter saído. A entrada continua depois que a atividade se vai.

## Removendo

Remover o intervals.icu mantém todas as atividades e valores que ele trouxe. Uma entrada por OAuth também é encerrada no intervals.icu, o que desconecta qualquer outro celular que use a mesma conta. Veja [removendo uma fonte](../removing-a-source/).

Para o que uma fonte dá que as outras não dão, veja [o que funciona sem o intervals.icu](../advanced/without-intervals-icu/).
