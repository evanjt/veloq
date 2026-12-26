---
title: Corrigindo uma seção
description: Renomear, cortar, juntar, desativar e o que cada uma dessas ações faz com os seus tempos.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

A detecção acerta a maioria das seções e erra algumas. Toda correção abaixo é sua para fazer e sua para desfazer.

## Renomear

Toque em **{{label sections.renameTitle}}** e digite um nome que você reconheça.

{{walk section-rename}}

## Cortar

Arraste as alças de início e fim para cortar a seção onde você quiser. Um corte precisa manter pelo menos {{fact sections.minTrimPoints}} pontos da linha, senão é recusado. Uma seção cortada é outro trecho de estrada, então os tempos dela são medidos sobre a nova linha.

{{walk section-trim}}

## Juntar

Duas seções que na verdade são a mesma estrada podem ser unidas. Quando uma seção tem outra parecida por perto, a página dela mostra um aviso. Toque no aviso e a folha **{{label sections.mergeSections}}** abre. Escolha a outra seção. O Veloq refaz a seção mantida usando as atividades das duas.

{{gallery merge-confirm candidates}}

Antes de gravar qualquer coisa, a prévia lista as atividades que uma junção deixaria de fora. São atividades sem nenhuma passagem pela linha mantida. A atividade continua na sua biblioteca. Ela só não é contada nessa seção.

## Desativar

Uma seção que você não quer pode ser desativada e reativada depois. Abra o menu da seção e escolha **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Quando uma correção não pega

Encontrar as seções de novo é outra ação, **{{label settings.reanalyzeSections}}**. Ela não mexe nas seções que você cortou ou desativou.

{{walk detection-rescan}}
