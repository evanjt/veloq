---
title: intervals.icu
description: O que entrar com o intervals.icu traz, como ele se mantém atualizado, e OAuth contra chave de API.
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

O intervals.icu é a fonte com mais coisa dentro. O Veloq não tem conta própria nem servidor que guarde o seu treino: a entrada liga a biblioteca do seu celular à sua conta do intervals.icu, e as atividades são copiadas para o celular.

## O que ele traz

Atividades, bem-estar, condicionamento e forma, o calendário de treino, e o seu perfil e zonas. O calendário é lido inteiro e mantido no celular. O que o Veloq pode enviar de volta a ele, e quando, está em [trocar planos](../exchanging-plans/). Condicionamento, fadiga, forma e eFTP são valores que o intervals.icu calcula, então ficam em branco sem ele. Atividades novas chegam quando o intervals.icu as envia, o que exige a entrada por OAuth.

## Clima

A temperatura, a sensação térmica e o vento de uma atividade são o clima que o intervals.icu guarda para ela. O intervals.icu os envia com a atividade, e o Veloq os copia junto com o resto. O Veloq não consulta nenhum serviço de clima e não envia posição nem hora para obter algum. Uma atividade para a qual o intervals.icu não guarda clima não mostra nenhum.

Numa atividade, o cartão de Condições mostra **{{label activity.stats.weatherFromIntervals}}** quando a temperatura é a do intervals.icu. Uma temperatura marcada como do seu dispositivo é o sensor da própria gravação, e o cartão a nomeia assim.

A página de tarefas em segundo plano dá a mesma resposta para a sincronização e os downloads: **{{label backgroundJobs.page.source.weather}}**. Veja [tarefas em segundo plano](../../data/background-jobs/).

## Duas formas de entrar

- **OAuth** é o jeito usual. Você entra na página do próprio intervals.icu, o Veloq pede acesso de leitura às suas atividades, bem-estar, calendário e ajustes, e pede acesso de escrita às atividades quando a primeira gravação quiser enviar, e acesso de escrita ao calendário quando você ligar **{{label planExchange.switch}}**. Só o acesso de leitura é pedido ao entrar. A troca passa por um pequeno intermediário que guarda o segredo do app e nenhum dado seu. Ele permite que o intervals.icu envie alertas para o celular.
- **Uma chave de API** é uma chave que você copia dos ajustes do seu intervals.icu. O Veloq a confere com o intervals.icu antes de guardá-la. Ela não recebe alertas push.

Abra a fonte pela sua lista **{{label sources.title}}** para trocar de um jeito para o outro. Qual você usou aparece na página da fonte.

{{gallery source-detail intervals}}

## Quando você apaga uma atividade lá

Uma atividade que você apaga no intervals.icu some do celular na próxima sincronização, a menos que outra fonte também a tenha. O Veloq guarda uma entrada de histórico dela com nome, esporte, início, distância e o motivo de ela ter saído. A entrada continua depois que a atividade se vai.

## Removendo

Remover o intervals.icu mantém todas as atividades e valores que ele trouxe. Uma entrada por OAuth também é encerrada no intervals.icu, o que desconecta qualquer outro celular que use a mesma conta. Veja [removendo uma fonte](../removing-a-source/).

Para o que uma fonte dá que as outras não dão, veja [o que funciona sem o intervals.icu](../advanced/without-intervals-icu/).
