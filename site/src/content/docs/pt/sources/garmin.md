---
title: Garmin
description: Lendo suas atividades e seu bem-estar da Garmin com uma chave criada no Garmin Connect, sozinha ou junto com o intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Algumas atividades da Garmin nunca chegam ao intervals.icu, e outras chegam sem os dados. Uma chave da Garmin permite que o Veloq as leia direto da Garmin. Ela traz todas as atividades até a sua primeira, e o seu bem-estar.

## Criando a chave

Você cria a chave no Garmin Connect. A folha da Garmin no Veloq leva até a página, recebe a chave que você colar e diz na hora se a Garmin a aceitou, se ela foi copiada inteira e se consegue ler as suas atividades. A chave fica no celular e vai só para a Garmin. Use dentro dos termos da Garmin.

## Sozinha ou junto com o intervals.icu

Ela não precisa de conta no intervals.icu. Se você também entrar com o intervals.icu, a chave é adicionada ao lado e nunca o substitui, então os alertas e o calendário do intervals.icu continuam ligados. As atividades que o intervals.icu não tem ficam na tua biblioteca e aparecem nas tuas listas, mas não mudam os números de condição física. Se as duas fontes têm atividades nos mesmos dias mas quase nenhuma corresponde, a lista de Fontes avisa que cada atividade pode aparecer duas vezes.

## Quando atualiza

A Garmin não envia push. O Veloq busca quando o app abre, ao atualizar e em segundo plano, então a atividade desta manhã já está lá quando você abre o app, e não no segundo em que ela termina. A primeira busca volta um mês de cada vez e pode demorar. Você pode pausá-la na página dela, em Tarefas em segundo plano, e Retomar continua do mês em que parou. Uma pausa vale até você tirá-la, e atualizar não a tira. Cancelar execução encerra a busca em andamento sem pausar. Se a Garmin recusar a chave, a página oferece Abrir a página da Garmin, onde você a troca. O detalhe está em [como a sincronização funciona](../advanced/how-sync-works/).

## Removendo

Remover a Garmin apaga a chave do celular e mantém todas as atividades que ela trouxe. Você vai precisar de uma chave nova para conectar de novo, e a antiga continua funcionando na Garmin até você apagá-la lá. Uma atividade que você apaga na Garmin não é removida do Veloq. Veja [removendo uma fonte](../removing-a-source/).
