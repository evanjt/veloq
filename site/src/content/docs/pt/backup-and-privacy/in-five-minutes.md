---
title: Backup e privacidade em cinco minutos
description: Onde fica o backup no app, a chave de recuperação que ele pede primeiro e para onde um backup vai.
sidebar:
  order: 2
translatedFrom: 7d53679b204c099f96cdbd6fec85e62533eaaa12
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is off until you turn it on, and then it is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
  - says: Under Catching up, the screen says why the original files download, a few at a time in the background, and that nothing else waits for them.
    proof: src/features/settings/components/backup/CatchUpSection.tsx
---

Abra **{{label backup.title}}** nas Configurações.

{{walk settings-backup}}

## A primeira coisa que ele pede

Uma instalação nova mostra **{{label backup.pausedForKeyAction}}** e avisa que os backups esperam até você fazer isso. Não é chatice. Todo backup é selado com uma chave de recuperação, e um backup que você não consegue abrir não é backup. Salve a chave uma vez e o backup que estava esperando roda. Uma exportação feita antes disso é um arquivo que você escolhe, e só a forma criptografada precisa da chave. [A chave de recuperação](../recovery-key/) explica como.

## Depois, ligue

**{{label backup.autoBackup}}** faz backup todo dia depois da sincronização. Os nomes das suas seções, suas edições e suas configurações estão sempre nele. Arquivos de atividade, streams e dados de bem-estar são escolhas separadas em **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Um backup vai só para onde você apontar: este dispositivo, uma pasta, um servidor WebDAV ou Nextcloud, ou o Google Drive. No iPhone, o iCloud Drive também está lá, só para nomes, seções e configurações, já que a Apple não permite dados de saúde e fitness no iCloud.

A cópia no dispositivo é a que vale lembrar. No iPhone ela fica dentro do app, então desinstalar o Veloq a apaga, e é o backup do próprio iPhone que a leva para um iPhone novo. No Android ela fica desligada até você ligá-la, e então vai por padrão para Documents/Veloq, que sobrevive a uma desinstalação mas não a um telefone perdido, e nada num telefone Android passa para um novo. Uma pasta, um servidor ou o Drive é o que sobrevive à perda do telefone, então adicione um. O Drive existe só no Android e os backups dele não podem ser restaurados num iPhone, então escolha uma pasta ou um servidor se você puder trocar de plataforma.

## Pondo em dia

A partir da versão 0.5, o Veloq guarda no telefone o arquivo original de cada atividade, para que a sua biblioteca seja sua para fazer backup. Enquanto ainda faltam arquivos, **{{label backup.catchUpTitle}}** avisa e informa o ritmo. Eles chegam poucos por vez, em segundo plano, e nada mais espera por eles.

## Duas coisas que valem a pena fazer primeiro

1. Salvar a chave de recuperação.
2. Adicionar um destino que não seja o telefone.

## Quando algo parece errado

Um backup que falha diz o motivo nesta tela. [Quando algo dá errado](../when-something-goes-wrong/) explica cada mensagem.
