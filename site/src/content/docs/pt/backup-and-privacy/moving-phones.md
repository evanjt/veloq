---
title: Mudando para outro telefone
description: Trazendo sua biblioteca de volta num telefone novo, a partir de um destino ou de um arquivo.
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

Você precisa de duas coisas no telefone novo: o seu login e a chave de recuperação. Pegue a chave antes de apagar o telefone antigo.

## O jeito fácil

Entre no telefone novo, ou comece sem conta. Se o Veloq encontrar um backup, um cartão no feed avisa e mostra quando ele foi gravado. Nada é aplicado até você dizer que sim. Se disser que não, você pode restaurar quando quiser em **{{label backup.title}}**.

Se o backup estiver selado, o Veloq pede a chave de recuperação. Digite com ou sem os espaços.

## Restaurando manualmente

Abra **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** abre um arquivo de backup que você salvou.
- **{{label backup.history}}** lista os backups de cada destino que você configurou. Configure antes o mesmo lugar no telefone novo, depois toque em **{{label backup.restoreFromDestination}}**.

A cópia no dispositivo não aparece nessa lista. No iPhone ela volta sozinha, num telefone novo, a partir do backup do próprio iPhone. No Android nada no telefone passa para um novo, então adicione uma pasta, um servidor ou o Google Drive. Para restaurar num telefone que já tem uma biblioteca, adicione uma pasta ou um servidor e importe de lá.

O Google Drive é oferecido só no Android, e os backups dele ficam numa pasta que só o Veloq consegue abrir. Eles não podem ser restaurados num iPhone. Se você pode passar do Android para um iPhone, adicione uma pasta ou um servidor além do Drive. Suas atividades ainda sincronizam de novo pelo intervals.icu ou pela Garmin.

## O que volta

A restauração substitui suas configurações e os nomes das seções pelos do backup. Suas atividades voltam de onde vieram, intervals.icu ou Garmin, conforme sincronizam de novo, e os nomes das suas seções as encontram quando elas chegam. Atividades que nenhuma fonte conectada guarda só estão no backup se você ligou os dados de atividade em **{{label backup.sectionDestinations}}**.

Cada telefone guarda a sua própria biblioteca. Nomes, seções, rótulos e levantamentos pareados que você muda num telefone não chegam ao outro. As atividades chegam, pelos serviços que você conecta.

## Um backup de outra biblioteca no telefone

Se o telefone já guarda um backup escrito sob outra biblioteca, o Veloq para de escrever os próprios backups para não sobrescrevê-lo. Ele nunca oferece esse backup no feed de uma biblioteca em uso. Abra **{{label backup.title}}** e o registro aparece como **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** abre esse registro e pergunta antes de substituir qualquer coisa. **{{label backup.foreignRecordReplace}}** pergunta mais uma vez e então deixa o próximo backup sobrescrevê-lo.

## Uma coisa que ele não leva

Um backup nunca guarda a localização da sua casa. Depois de uma restauração, o Veloq avisa que a casa ficou de fora e oferece **{{label backup.setExportHome}}**. Até você definir de novo, as exportações deixam de fora o início e o fim de cada atividade. [Deixando a sua casa de fora](../leaving-home-out/) explica por quê.
