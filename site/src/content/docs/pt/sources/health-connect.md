---
title: Health Connect
description: Trazendo treinos e bem-estar dos apps de um celular Android pelo Health Connect.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

No Android, o Health Connect é onde os apps do seu celular colocam seus treinos e números do dia. O Veloq lê dele como uma única fonte, então uma atividade gravada por um app de relógio ou de ciclismo pode chegar à biblioteca sem conta.

## Adicionando

Adicione o Health Connect pela lista **{{label sources.title}}** na página da sua conta, com **{{label feed.emptyLibrary.addSource}}**. O Veloq pergunta primeiro se cópias lacradas dos dados dele podem ir para o seu armazenamento de backup, e depois o Android pergunta quais tipos de dados compartilhar. Se o acesso não for dado, a página da fonte avisa e leva você aos ajustes do celular. O Veloq só lê e não declara nenhuma escrita.

{{gallery sources-screen held}}

## Trinta dias, a menos que você libere mais

Por padrão o Health Connect compartilha os últimos 30 dias. A página da fonte avisa enquanto esse for o limite. Libere dados antigos nos ajustes do celular e volte ao Veloq, que lê a permissão de novo, e o histórico mais antigo entra.

## Cada leitura é uma tarefa

Enquanto o Health Connect está conectado, a lista de tarefas em Sincronização e downloads tem uma linha chamada Lendo os seus dados de saúde. Cada leitura é uma execução no histórico dela, com quantas atividades ela adicionou, alterou ou removeu. Se a parte de bem-estar de uma leitura falhar depois de os treinos terem chegado, a execução termina como parcialmente concluída com o seu motivo, e a página da fonte mostra o mesmo motivo.

## Apagando um treino

Se você apagar um treino no app de saúde, ele some do Veloq também, a menos que você tenha acrescentado algo a ele. Remover a fonte é diferente: todos os treinos ficam.

## Com outras fontes

Os números de bem-estar de um dia podem vir do Health Connect quando o intervals.icu e a Garmin não têm nenhum, e antes do Apple Health e dos arquivos. Veja [qual valor vence](../advanced/which-figure-wins/) e [removendo uma fonte](../removing-a-source/).
