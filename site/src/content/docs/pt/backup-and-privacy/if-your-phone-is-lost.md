---
title: Se o seu telefone for perdido
description: O que desligar, e em que ordem, quando um telefone com a sua biblioteca é perdido ou roubado.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Faça na ordem. Cada passo fecha um lugar que o telefone perdido ainda alcança. O telefone vem primeiro, porque só a plataforma consegue chegar nele.

## Em ordem

1. **Bloqueie ou apague o telefone.** Use o Buscar (Find My) no iPhone, ou o Encontre Meu Dispositivo (Find My Device) no Android. Apagar o telefone remove o Veloq e a biblioteca que está nele.
2. **Remova o Veloq nas configurações do intervals.icu.** O telefone consegue ler a sua conta até você fazer isso. Suas atividades continuam no intervals.icu, intactas.
3. **Troque a senha do seu servidor WebDAV.** Pule se você não fazia backup num servidor WebDAV. O backup automático guarda o login no telefone.
4. **Remova o Veloq da sua conta Google.** Pule se você não fazia backup no Google Drive. Os backups já gravados ficam no seu Drive até você apagá-los.
5. **Apague a chave da Garmin na Garmin.** Pule se você não entrou na Garmin com uma chave. A chave fica guardada no telefone.
6. **Desvincule o telefone antigo em cada computador.** Abra a lista de dispositivos no [Connect](../../connect/linking-a-computer/) de cada computador que estava vinculado e desvincule o telefone por lá.
7. **Restaure no telefone novo.** Entre na conta e siga [Mudando para outro telefone](../moving-phones/). Restaure depois que o telefone perdido não conseguir mais gravar no seu backup.
8. **Troque a chave de recuperação se ela ficava no telefone perdido.** Gere uma chave nova depois da restauração. Os backups continuam usando a chave antiga até a nova ser salva. Um arquivo que você exportou ou copiou para outro lugar ainda abre com a chave antiga.

## O que não dá para desfazer

Ninguém consegue alcançar um telefone perdido de fora. O Veloq não pode apagá-lo, bloqueá-lo nem impedi-lo daqui. Os passos acima fecham o que o telefone consegue alcançar. Eles não removem o que o telefone já guarda.

Se a chave de recuperação ficava só no telefone perdido, ninguém consegue abrir os backups que ela selou. Nem o Veloq.

## Começando sem a chave

Num telefone novo, o Veloq pede a chave de recuperação quando encontra um backup selado. Se você não tem a chave, escolha **I don't have this key**, depois **Start without it**. O Veloq começa com uma biblioteca vazia e nada é apagado. As atividades voltam do intervals.icu e das outras fontes que você conectar. Edições, nomes de seções e configurações que só aquele backup guardava não voltam. O backup continua onde está, então uma chave encontrada depois ainda pode abri-lo pelas Configurações.
