---
title: Quando algo dá errado
description: O que significam as mensagens de backup e restauração, e o que fazer em cada caso.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Abra **{{label backup.title}}**. Uma falha aparece no destino que falhou, com o dia da última tentativa.

{{walk settings-backup}}

## Os backups estão pausados

**{{label backup.pausedForKey}}.** Abra [a chave de recuperação](../recovery-key/) e salve-a.

## Um destino é recusado

- **O servidor rejeitou seu usuário ou senha.** Edite o destino e teste a conexão de novo.
- **O servidor não encontrou a pasta de backup.** O endereço do servidor está errado. Confira.
- **O servidor ficou sem espaço.** Libere um pouco ou escolha outro destino.
- **O Google Drive precisa que você entre de novo.** Toque em **{{label backup.carrierGoogleDriveSignIn}}** ao lado do Google Drive.
- **O Veloq não consegue mais acessar a pasta de backup.** Escolha a pasta de novo.
- **O Veloq não conseguiu gravar o backup neste telefone.** O telefone está cheio. Libere armazenamento e faça o backup.

## Ele vai tentar de novo

**O servidor não respondeu** e **O Veloq não conseguiu alcançar o servidor** não são culpa sua e não pedem nada de você. O Veloq tenta de novo mais tarde. O mesmo vale para um backup que ele gravou mas não conseguiu reler para conferir.

Uma queda curta não aparece. Se um destino não responde há três dias ou mais, a tela de backup e restauração o cita numa linha própria com o dia em que ele respondeu pela última vez, e a falha aparece nesse destino. A linha de cima cita só os lugares que guardam a cópia mais recente. Quando o destino volta a responder, a linha dele e a falha somem. A linha de backup na tela de tarefas em segundo plano dá a mesma resposta: ela espera enquanto uma cópia está devida e só precisa de você numa falha que esta tela nomeia.

## Uma restauração não deu certo

- **Essa chave não abre este backup.** A chave que você digitou não é a que o selou. Se você trocou a chave, o backup pode ser de antes. Tente a antiga.
- **Este backup pertence a outra conta.** Entre nessa conta para restaurá-lo.
- **O arquivo de backup está vazio ou não existe.** O arquivo não chegou inteiro. Baixe de novo.

Nada de uma restauração interrompida é aplicado. Ela continua sozinha na próxima vez que você abrir o app, ou você pode **{{label backup.discardImport}}** e a sua biblioteca fica como está.
