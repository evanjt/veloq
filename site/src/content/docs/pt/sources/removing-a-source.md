---
title: Removendo uma fonte
description: O que remover uma fonte interrompe, o que ela mantém e a única coisa que apaga.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Você pode tirar uma fonte a qualquer momento, uma de cada vez. A biblioteca está no seu celular, então remover muda o que a biblioteca continua recebendo, não o que ela já guarda.

## O que fica

Toda atividade e valor que a fonte trouxe fica e continua contando nas suas seções, recordes e mapa de calor. Remover o intervals.icu não tira suas atividades do celular, e remover a Garmin não tira as atividades da Garmin.

## O que a confirmação diz

{{gallery source-detail intervals}}

A página da fonte tem uma linha, **{{label sources.remove}}**, que a remove. Ela pergunta uma vez e lista, para aquela fonte:

- o que para: treinos planejados, busca, envios, alertas, como você se sentiu, e clima e outros valores da atividade, onde vêm só dessa fonte
- treinos planejados que ficam ocultos até você adicionar o intervals.icu de novo
- gravações esperando para serem enviadas, que são recusadas
- quantas atividades outra fonte também tem, e quantas não estão em nenhuma outra e ficam no celular
- os detalhes de perfil e limiares que ela forneceu, as únicas coisas apagadas

Remover a Garmin também apaga a chave do celular. A chave continua funcionando na Garmin até você apagá-la lá. Remover uma entrada OAuth do intervals.icu também encerra o acesso do Veloq no intervals.icu, o que desconecta outros celulares que usam a conta. Se não for possível alcançar o intervals.icu para encerrar, o Veloq avisa e você pode remover o acesso nos ajustes do intervals.icu.

## Adicionando de volta

Uma fonte removida continua na lista marcada como removida, com as atividades mantidas. Escolhê-la abre a folha de adicionar, e adicioná-la de novo reaproveita a mesma linha. A Garmin precisa de uma chave nova.

## Armazenamentos de saúde

Remover o Health Connect ou o Apple Health mantém os treinos deles. Já apagar um treino no app de saúde o remove do Veloq, a menos que você tenha acrescentado algo a ele.

Um relógio no cabo não é uma fonte que se adiciona ou remove. Desligue **{{label experimental.usbWatch.title}}** na página de recursos experimentais para pará-lo, e o que ele trouxe fica, como com qualquer arquivo. Veja [Um relógio Garmin no cabo](../garmin-watch-cable/).

Para o que cada fonte oferece, veja [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [arquivos](../files-and-whole-exports/), [Apple Health](../apple-health/) e [Health Connect](../health-connect/).
