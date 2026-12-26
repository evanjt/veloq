---
title: O comando veloq
description: Cada subcomando do veloq, as flags que dividem, como ele imprime para scripts, os códigos de saída e onde guarda o pareamento.
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---

`veloq` é um comando para um computador vinculado ao seu celular. Ele faz o que a página Connect faz, a partir de um terminal, então pode entrar num script. A biblioteca continua no celular, e cada comando pede só o que precisa.

{{diagram import-from-a-folder}}

## Vincular

`veloq pair` mostra um QR code no terminal. Abra **{{label remoteLink.title}}** no celular e escaneie dentro de {{fact link.pairingSeconds}} segundos. O celular pergunta o que o computador pode fazer antes de compartilhar qualquer coisa.

{{walk settings-linked-devices}}

`--scope` lista o que pedir além da leitura, entre `read`, `import`, `edit` e `delete`. Sem ele, o comando pede `import`, e a leitura é sempre incluída.

O pareamento fica num arquivo, um celular por arquivo. Parear de novo o substitui. `--state` indica outro arquivo, então dois celulares precisam de dois arquivos de estado. `veloq agent --pair` guarda o pareamento do agente num arquivo próprio, ao lado deste. Um vínculo expira depois de {{fact link.idleDays}} dias sem conexão, e cada conexão o renova.

## Os subcomandos

| Comando | O que faz |
|---|---|
| `veloq pair` | Vincula este computador a um celular. |
| `veloq phones` | Lista os celulares que anunciam o link nesta rede, e o pareado. `--listen` define por quantos segundos escutar. |
| `veloq import PATH...` | Examina os caminhos, envia o que o celular não tem, mostra a prévia do celular e pergunta. |
| `veloq export --form FORM DIR` | Escreve a biblioteca numa pasta. |
| `veloq get METHOD [JSON]` | Faz uma leitura ao celular. Um método que escreve é recusado. |
| `veloq call METHOD [JSON]` | Chama qualquer método, de leitura ou de escrita. |
| `veloq methods` | Lista todos os métodos, o direito de que precisam e o que fazem. |
| `veloq dash` | O [painel no terminal](../the-terminal-dashboard/). |
| `veloq agent` | Um [servidor para um agente](../giving-an-agent-your-library/), que só lê. `--pair` vincula o agente antes. |
| `veloq connect` | Serve a página Connect a partir deste computador. |
| `veloq relay` | Roda [um relay seu](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` e `veloq SUBCOMMAND --help` listam todas as flags.

### Flags que todo comando divide

`--json` imprime um objeto JSON por linha, `--phone ADDR:PORT` dá o endereço direto do celular (ou `VELOQ_LINK_PHONE`) para tentar antes do relay, `--relay` e `--stun` indicam um relay ou servidor STUN seu, `--direct-only` nunca usa o relay, `--state` indica o arquivo de pareamento, e `--wait-limit` define por quantos segundos esperar o celular voltar. Sem `--wait-limit`, o comando espera para sempre.

## Importar

`veloq import` aceita pastas, arquivos e pacotes de arquivos FIT, GPX e TCX. Ele pergunta ao celular quais arquivos já tem e envia só o resto. O celular os examina e mostra uma prévia, que você confirma, ou que `--yes` confirma por você. O celular precisa estar aberto e desbloqueado para as atividades entrarem.

`veloq import --watch --yes DIR` continua rodando e importa cada arquivo que aparece ou muda, sem prévia, então precisa de `--yes`. Um arquivo conta quando o tamanho e a hora dele ficam iguais por `--settle` segundos (2 por padrão), e as pastas são listadas de novo a cada `--rescan` segundos (10 por padrão), para discos que não avisam das mudanças. Cada arquivo termina como sent, held, duplicate, unreadable, rejected ou waiting.

## Exportar

`veloq export` escreve `fit`, `gpx`, `table` ou `decrypted`, que correspondem a Arquivos FIT, Arquivos GPX, Tabela de atividades e Arquivo aberto da página Connect. Não existe a forma selada, que a página e o Python têm. `--since` e `--until` aceitam um dia no formato `YYYY-MM-DD`, lido como o relógio de parede em que a atividade foi gravada e sem deslocamento pelo fuso deste computador, ou segundos nesse mesmo relógio, e `--sports` aceita famílias de esporte entre Ride, Winter, Run, Water, Foot, Strength e Other.

## Saída e códigos de saída

O progresso vai para a saída de erro padrão e os resultados para a saída padrão. Com `--json`, cada linha é um evento: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` ou `exported`. Um evento `waiting` diz o motivo: `background`, `dropped`, `silent` ou `locked`. `locked` é uma escrita enquanto o celular não está com o Veloq na frente, e abrir o Veloq deixa ela seguir.

| Saída | Significa |
|---|---|
| 0 | Concluído, ou nada a enviar |
| 1 | Um erro, como texto na saída de erro padrão, ou como um evento `error` na saída padrão com `--json` |
| 2 | Uma importação foi recusada, ou não guardou nada |

Para o celular, o vínculo do comando aparece na lista como `veloq-link-example`.
