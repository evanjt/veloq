---
title: A API do link
description: Como os métodos do celular são nomeados e permitidos, as versões do protocolo, os limites de uma conexão, os erros que uma chamada pode devolver e o que o link não oferece.
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Tudo o que a página Connect, o comando `veloq` e o pacote Python fazem é uma chamada a um método com nome no celular. Esta página traz o que quem escreve scripts precisa saber sobre essas chamadas. Não é uma interface web: o celular não oferece endereço nenhum para enviar um pedido.

## Sem endereço web

Não existe interface HTTP ou REST, nem servidor no seu computador que guarde os seus dados. Um script alcança o celular pelo [comando `veloq`](../the-veloq-command/), pelo [pacote Python](../scripts-in-python-and-a-shell/) ou pelo cliente em Rust, e cada um mantém o vínculo criptografado descrito em [o que o link envia](../../../connect/advanced/what-the-link-sends/).

## Métodos

Um método tem um nome, como `feed.page`, o direito de que precisa, se escreve ou não e uma descrição. `veloq methods` lista todos os métodos de um celular com o respectivo direito, e `veloq get METHOD '{"limit":5}'` e `veloq call` executam um com os parâmetros em JSON.

O motor é dono da tabela. A lista de métodos, os tipos em TypeScript e o esquema JSON são gerados a partir dela, então um método acrescentado no motor aparece nos três.

Cada chamada precisa de um entre quatro direitos, que o atleta concede no pareamento:

| Direito | Deixa um dispositivo |
|---|---|
| read | Fazer toda leitura e exportar a biblioteca. Todo dispositivo o tem sempre |
| edit | Renomear, excluir, alterar ajustes e editar seções |
| import | Trazer arquivos de atividade |
| delete | Remover uma seção, um treino de força ou uma etiqueta de todas as atividades |

Nenhum método apaga uma atividade.

## Versões do protocolo

O celular e um cliente informam, em `link.hello`, que é enviado primeiro, a versão mais nova e a mais antiga que falam, e conversam na mais alta que os dois têm. A versão atual é {{fact link.protocol}}, e a mais antiga que o celular ainda atende é {{fact link.oldestProtocol}}. Um cliente mais velho que a mais antiga do celular, ou um celular mais velho que o cliente, é avisado para atualizar.

A partir da versão 3, uma resposta é um conjunto de frames binários: cada um carrega até 16 KiB atrás de um cabeçalho de 10 bytes, e uma resposta longa é compactada com gzip antes de ser dividida.

## Limites

- Uma conexão aceita {{fact link.asksOutstanding}} pedidos em andamento. O seguinte recebe `busy` como resposta e não é executado.
- Uma lista responde no máximo {{fact link.pageRows}} linhas por página. Peça a página seguinte para continuar lendo.
- Uma exportação é lida em blocos de no máximo 1 MiB.

## Erros

| A resposta | Significa |
|---|---|
| `not linked` | O celular não tem vínculo para este dispositivo, ou o vínculo foi encerrado |
| `not permitted: this device has no X scope` | A chamada precisa de um direito que o dispositivo não recebeu |
| `phone locked` | Uma escrita, enquanto o Veloq não está na frente no celular |
| `unknown method: NAME` | O celular não tem método com esse nome |
| `busy` | Já havia {{fact link.asksOutstanding}} pedidos em andamento |
| `bad id` | O id do pedido é um que um frame não consegue carregar |
| `version` | As duas pontas não têm nenhuma versão de protocolo em comum |
