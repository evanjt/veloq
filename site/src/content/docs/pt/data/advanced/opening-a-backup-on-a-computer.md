---
title: Abrindo um backup num computador
description: Lendo um backup selado ou uma exportação criptografada com a chave de recuperação e sem celular, usando o comando veloq-unseal.
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---
Você não precisa do Veloq, nem de um celular, para ler um backup selado. Precisa dos arquivos e da chave de recuperação. O `veloq-unseal` é um comando pequeno que os abre e escreve as suas atividades como arquivos FIT, que a maioria dos programas de treino lê.

Ele lê o que um destino guarda, então primeiro leve os arquivos para o computador: a pasta **Veloq** de um servidor WebDAV, a pasta em que o Veloq escreveu, ou uma exportação criptografada que você fez em **{{label backup.sectionExport}}**. Um backup do Google Drive fica numa pasta oculta que só o Veloq abre, então para esse, faça uma exportação criptografada. [Como os backups são selados](../how-backups-are-sealed/) diz o que é cada arquivo.

## Conferindo o download

Cada versão lista o resumo SHA-256 de cada arquivo que anexa em `SHA256SUMS`. Na pasta onde você baixou, confira os arquivos que você tem com:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Uma linha que termina em `OK` bate com o arquivo com que a versão foi montada. `FAILED` quer dizer que o arquivo foi alterado ou danificado depois que a versão foi publicada, então baixe de novo antes de abrir um backup com ele.

## Rodando

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` é uma pasta de backup, um zip de exportação criptografada ou um arquivo selado, e `OUTPUT_DIR` é criada se não existir. A chave de recuperação é lida da variável `VELOQ_RECOVERY_KEY`, do arquivo indicado por `--key-file`, ou de um prompt. Ela nunca é aceita na linha de comando, onde a lista de processos e o histórico do shell a guardariam. Espaços, hífens e maiúsculas ou minúsculas na chave não importam.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

A chave acima é um exemplo e não abre nada.

## O que sai

- Um arquivo para cada atividade, como o backup o guarda: o original, com a própria extensão (`.fit`, `.gpx`, `.tcx` ou `.health.json`). Uma atividade sem original ganha um arquivo FIT reconstruído a partir das linhas guardadas. Um arquivo a mais guardado ao lado de um original sai como `<activity key>-<n>.<extension>`.
- `record.json`: os nomes das suas seções, edições e ajustes, lidos do registro mais novo da pasta. Uma pasta guarda todos os registros, então a ferramenta diz qual leu e quantos mais antigos deixou de lado. Um registro sob outro id de chave da mesma chave de recuperação, como uma restauração num celular novo deixa, é escrito numa pasta própria com o nome desse id de chave.
- `activity.json`, quando sessões de força que você gravou estão no backup.
- `wellness.json`, quando linhas de bem-estar estão no backup.

Uma atividade que os pacotes guardam só como linhas do próprio Veloq não tem original nem arquivo FIT, então nada próprio é escrito, e o comando lista essas no fim. Qualquer coisa recusada, ausente ou contradita pela lista de meses é impressa como problema, e o comando sai com 1.

## Quando ele para

| Ele diz | Quer dizer |
|---|---|
| No sealed record was found | A pasta tem pacotes mas não o registro. O registro carrega o envoltório da chave, então ele precisa estar ao lado deles |
| The recovery key does not open the sealed record | A chave está errada, ou pertence a outra biblioteca. Um backup feito antes de você trocar a chave precisa da antiga |
| Holds no sealed objects | A entrada não tem arquivos selados |

Os códigos de saída são 0 para uma execução limpa, 1 para um problema e 2 para uso errado ou nenhuma chave.
