---
title: Apple Health
description: Trazendo treinos e, se você quiser, bem-estar do Apple Health num iPhone.
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

No iPhone, o Apple Health é uma fonte própria. Ele guarda treinos do seu relógio e de outros apps, e o Veloq os lê para a biblioteca com os trajetos, frequência cardíaca, potência, cadência, velocidade e distância.

## Adicionando

Adicione o Apple Health pela lista **{{label sources.title}}** na página da sua conta, com **{{label feed.emptyLibrary.addSource}}**. O Veloq pergunta antes de perguntar ao celular: cópias lacradas dos seus dados do Apple Health podem ir para o armazenamento de backup que você escolheu, e nada ali pode ser lido sem a sua chave de backup. Depois o celular pergunta quais tipos de dados compartilhar. Você pode permitir menos, e o Veloq lê só o que você permitir.

{{gallery sources-screen held}}

## Bem-estar é um segundo interruptor

Os treinos vêm com a fonte. O bem-estar, ou seja, frequência cardíaca em repouso, VFC, sono, peso e passos, é um interruptor na página da fonte, porque muita gente já recebe isso da Garmin ou do intervals.icu. Com ele ligado, o Apple Health passa a ser uma das fontes de onde um dia de bem-estar pode tirar um valor, classificada depois de intervals.icu, Garmin e Health Connect. [Qual valor vence](../advanced/which-figure-wins/) tem a ordem.

## Cada leitura é uma tarefa

Enquanto o Apple Health está conectado, a lista de tarefas em Sincronização e downloads tem uma linha chamada Lendo os seus dados de saúde. Cada leitura é uma execução no histórico dela, com quantas atividades ela adicionou, alterou ou removeu. Se a parte de bem-estar de uma leitura falhar depois de os treinos terem chegado, a execução termina como parcialmente concluída com o seu motivo, e a página da fonte mostra o mesmo motivo.

## Apagando um treino

O Veloq só lê e não escreve nada de volta. Se você apagar um treino no app de saúde, ele some do Veloq também, a menos que você tenha acrescentado algo a ele. Remover a fonte é diferente: todos os treinos ficam.

Veja [removendo uma fonte](../removing-a-source/).
