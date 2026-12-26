---
title: O painel no terminal
description: As doze abas do veloq dash, as teclas, com que frequência ele pergunta ao celular e a cópia selada que guarda para quando o celular está longe.
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---

`veloq dash` acompanha a biblioteca num terminal. Ele mantém um vínculo com o celular e desenha o que o celular responde. Só lê e nunca altera nada, então pede apenas o direito de leitura.

## As abas

Uma tecla abre cada aba, e Tab e as setas passam de uma para outra.

| Tecla | Aba | Teclas próprias |
|---|---|---|
| `1` | Resumo | |
| `2` | Atividades | Enter abre, Espaço marca (dez no máximo), `f` esporte, `s` ordem, `/` busca |
| `3` | Fitness | `[` e `]` escolhem 42, 90, 180 ou 365 dias |
| `4` | Insights | |
| `5` | Recordes | `[` e `]` escolhem 42, 90 ou 365 dias, ou tudo |
| `6` | Seções | `v` alterna entre seções e rotas, `s` ordem, `/` busca, Enter abre |
| `7` | Calendário | `[` e `]` andam quatro semanas |
| `8` | Zonas | `[` e `]` escolhem 7, 28, 90 ou 365 dias, `s` esporte |
| `9` | Curvas | `[` e `]` comparam 42, 90 ou 365 dias com o período anterior, `s` curva |
| `0` | Força | `[` e `]` escolhem 28, 90 ou 365 dias |
| `-` | Comparar | `a` eixo, para cima e para baixo escolhem uma série, `x` limpa as marcas |
| `=` | Biblioteca | |

Em toda aba, `j` e `k`, Page Up, Page Down, Home e End se movem, `r` lê de novo, `c` reconecta, `m` devolve o mouse ao terminal e `q` sai. Um clique funciona, e o clique com o botão direito é Escape. `--no-mouse` deixa o mouse com o terminal desde o início, para dar para selecionar texto.

## Como os números são desenhados

Cada número é desenhado conforme o seu tipo: áreas preenchidas para o que corre em sequência, barras para totais, pontos com uma estrela para o melhor sobre a faixa de tendência do motor nas tentativas de uma seção, e linhas finas para curvas e comparações. O esmaecimento precisa de um terminal com cor de 24 bits. Defina `NO_COLOR` para desligar a cor.

## Perguntando ao celular

O painel pergunta ao celular por mudanças a cada 2 segundos, mais ou menos, e pela sessão ao vivo a cada 10 segundos, mais ou menos. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> O celular precisa estar aberto para responder. Uma leitura pode ser respondida durante o breve despertar do celular, que a [página do link](../../../connect/advanced/what-the-link-sends/) descreve.

## A cópia que ele guarda

O que o painel abre fica guardado selado ao lado do arquivo de pareamento, em `pairing.json.copy`, até {{fact dash.copyAnswers}} respostas, e é desenhado enquanto o celular está longe. Passando disso, as respostas lidas há mais tempo são descartadas.

A chave do selo é calculada a partir do arquivo de pareamento ao lado dele. Ela protege uma cópia da pasta feita sem o arquivo de pareamento, e não protege um computador que outra pessoa use como se fosse você. `--no-copy` não guarda nada e apaga a cópia que existir.
