---
title: Editar uma atividade
description: Mudar o nome, o esporte e o esforço, adicionar rótulos, exportar, esconder uma atividade do mapa de calor e o que fica no seu telefone.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Tudo aqui começa no menu **Mais opções** da atividade. Ele reúne editar, rótulos, exportar, criar seção, esconder do mapa de calor e um link para a atividade no intervals.icu quando foi o intervals.icu que a trouxe.

{{walk activity-more-options}}

## Editar detalhes

Mude o nome, o esporte, a descrição e o esforço, de 1 a 10. Um nome pode ter até 200 caracteres e uma descrição, até 10.000.

Suas alterações ficam neste telefone. Elas sobrevivem a uma sincronização e nunca são enviadas de volta à fonte. Um campo que você deixa igual ao da fonte continua acompanhando a fonte, então um novo nome no intervals.icu ainda chega a uma atividade cujo nome você não mexeu. **Restaurar original** desfaz a sua edição.

A folha mostra o dia em que você mudou a atividade pela última vez. Um esporte que um treino de força pareado define é marcado como **definido pelo pareamento**, para você saber que não foi escolha sua. Sob o formulário, **Alterações** lista cada edição com o que foi e quem a fez: você, um computador vinculado ou um pareamento.

{{walk activity-edit}}

## Rótulos

Digite um rótulo ou escolha um que a biblioteca já tenha. Eles são seus, ficam neste telefone e aparecem como chips nos filtros do feed. Um rótulo aceita até 40 caracteres, uma atividade pode ter até 20 e maiúsculas não fazem diferença. As tags do intervals.icu não são lidas como rótulos.

{{walk activity-labels}}

Renomear ou remover um rótulo na biblioteca inteira só é possível pelo Veloq Connect, a página que você abre a partir de um computador. Veja [Connect](../../connect/).

## Exportar

Uma atividade pode ser salva como:

| Formato | Precisa de |
|---|---|
| GPX | um trajeto |
| FIT | um trajeto, amostras gravadas ou séries de força |
| JSON, CSV | séries de força |

Um formato que a atividade não consegue gerar fica acinzentado, com o motivo ao lado.

{{walk activity-export}}

## Criar uma seção

**Criar seção** coloca a atividade no mapa: toque onde a seção começa, toque onde ela termina e salve. Veja [rotas e seções](../../routes-and-sections/).

## Esconder do mapa de calor

Esconda uma atividade do mapa de calor e ela continua nas suas listas, nos seus totais e nas suas seções. Só sai do brilho. Em Ajustes, depois Mapas, há a lista do que você escondeu, cada item com um botão para mostrar de novo.

{{walk settings-maps}}

## Excluir

Não existe exclusão de uma única atividade no app, nem por um computador vinculado. O que existe é esconder uma do mapa de calor, deixá-la fora de uma rota e excluir a biblioteca inteira. Veja [exclusão](../../backup-and-privacy/deleting/).
