---
title: A chave de recuperação
description: O que é a chave de recuperação, onde guardá-la e o que acontece se você a perder.
sidebar:
  order: 3
translatedFrom: a775a445f211d564d30f2c1528ebb430234bac3c
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved when you tap I've saved it, on your word. Typing two of its groups back is an optional check of your copy.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#markSaved
  - says: Copying the key marks it sensitive on Android, and on iPhone keeps it off other devices and removes it from the clipboard after two minutes.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#KEY_CLIPBOARD_LIFE_MS
  - says: The key file is written to a folder of its own and deleted at once when you save it to the phone or back out, or the next time Veloq is in front a minute after you shared it, and any copy an older version left is removed at launch.
    proof: src/shared/native/shareFile.ts#shareSecretText
  - says: Saving the key marks it saved on your word, with no check needed, which releases the backups that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: Changing the key makes a new key, and backups keep using the old key until the new one is saved. Then everything is encrypted again under the new key, the old key opens nothing made after that, and a file already exported or copied elsewhere still opens with the old key.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: The device's own lock is asked before the key is changed.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
  - says: Veloq cannot reset or recover the key, because the key is made on the phone and the backup is sealed under it.
    proof: src/features/settings/lib/backup/backupKey.ts#makeSealedKey
  - says: With the phone in hand, Change makes a new key, and the backups are encrypted again under it once you save it.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: Losing both the phone and the key leaves nobody able to open the backup, Veloq included.
    proof: src/features/settings/lib/backup/backupKey.ts#sealUnder
  - says: Activities come back from the services they were synced from after a restore.
    proof: src/i18n/locales/en-GB.json#scopeMetadataCaptionFrom
---

Seus backups são selados. A chave de recuperação é o que os abre num telefone que nunca viu a sua biblioteca.

Abra **{{label backup.sectionRecoveryKey}}** em **{{label backup.title}}**.

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## Mostrando a chave

A chave aparece depois que o telefone confirma que é você, com o bloqueio que você já usa. Se você cancelar, **{{label backup.recoveryKeyUnlock}}** pergunta de novo. A chave é uma sequência de grupos curtos, e você pode digitá-la de volta com ou sem os espaços.

## Guardando

Escolha o que você vai conseguir achar daqui a um ano:

- **{{label backup.recoveryKeyCopy}}** coloca a chave na área de transferência, para colar em algum lugar. O Android é avisado de que o texto é sensível, então ele fica oculto nas prévias. No iPhone ela não vai para os seus outros dispositivos e é removida depois de dois minutos. O Android não tem esse temporizador, então a chave fica lá até você copiar outra coisa.
- **{{label backup.recoveryKeySavePasswordManager}}** entrega a chave ao seu gerenciador de senhas.
- **{{label backup.recoveryKeySaveFile}}** grava um pequeno arquivo de texto que você pode enviar para si mesmo ou imprimir. O Veloq apaga a cópia dele quando você salva o arquivo no telefone ou desiste. Quando você envia por outro app, a cópia é apagada na próxima vez que o Veloq estiver em primeiro plano, um minuto ou mais depois, para o outro app ter tempo de ler. Versões antigas deixavam uma cópia no cache, e o Veloq a remove ao abrir.

Guarde em outro lugar que não seja o telefone. Uma chave que só existe no telefone que você perdeu não é uma chave de recuperação.

A entrada no gerenciador de senhas e o arquivo trazem o dia em que a chave foi criada. Uma chave criada em outro dia é salva como uma nova entrada, então não substitui a que você já tem.

## Avisando o Veloq que você guardou

Toque em **{{label backup.recoveryKeyIveSaved}}** assim que a chave estiver num lugar que você vai achar. O Veloq acredita na sua palavra e segue em frente, e os backups que esperavam pela chave são liberados. Você não precisa provar nada.

Se quiser ter certeza de que a cópia é legível antes, toque em **{{label backup.recoveryKeyCheckCopy}}**. O Veloq pede dois grupos da chave. Um grupo errado pede que você confira e tente de novo, e nada se perde. Você também pode tocar em **{{label backup.recoveryKeySkip}}** nessa etapa para marcar a chave como salva sem digitá-los. Um backup ainda não pode ser aberto num telefone novo sem a chave, então guarde a cópia.

## Se você a perder

Um backup selado com uma chave que ninguém tem não pode ser aberto. O Veloq não consegue redefinir nem recuperar a chave, então o resultado depende do que você ainda tem.

**Se você ainda tem este telefone**, a chave pode ser trocada. Toque em **{{label backup.recoveryKeyChange}}**, depois que o bloqueio do próprio telefone confirmar que é você. Uma chave nova é criada e mostrada. Os backups continuam usando a chave antiga até você salvar a nova, então guarde a antiga até lá e não a descarte quando tocar em Change. Depois que a chave nova é salva, tudo é criptografado de novo com ela e enviado de novo a cada destino, e os backups antigos de lá são removidos quando os novos são confirmados. A chave antiga não abre nada feito depois disso. Um arquivo que você já exportou ou copiou para outro lugar ainda abre com a chave antiga, então guarde a antiga até esses arquivos sumirem.

**Se você perder este telefone e a chave**, ninguém consegue abrir o backup, nem o Veloq. Isso é definitivo. Você recomeçaria a partir dos serviços e arquivos de onde vieram as suas atividades.

Se uma restauração pedir a chave e você não a tiver, **{{label backup.recoveryKeyNoKey}}** diz onde procurar. Abra o Veloq no telefone antigo, se ainda o tiver, ou confira o seu gerenciador de senhas e os arquivos que você salvou. Se nenhum deles tiver a chave, ninguém consegue abrir aquele backup, nem o Veloq.
