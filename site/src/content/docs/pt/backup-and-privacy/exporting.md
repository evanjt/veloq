---
title: Exportando seus dados
description: Tirando sua biblioteca num arquivo só, criptografado ou aberto, e o que cada um contém.
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

Uma exportação é a sua biblioteca inteira num único .zip, feito agora, por você, para guardar ou levar para outro lugar.

Abra **{{label backup.sectionExport}}** em **{{label backup.title}}**.

{{walk backup-export}}

Toque em **{{label backup.exportBackup}}** e escolha um formato. A tela abre mesmo que você ainda não tenha salvado a chave de recuperação. Até salvar, só o formato descriptografado é oferecido, e o bloqueio do telefone é pedido antes de o arquivo ser gravado. O formato criptografado aparece assim que você salva a chave.

## Criptografado

**{{label backup.exportEncrypted}}** é o formato recomendado. Ele abre no Veloq em outro telefone, ou num computador com a sua chave de recuperação. Quem encontrar o arquivo não consegue lê-lo.

## Descriptografado

**{{label backup.exportDecrypted}}** é aberto e sem proteção. As atividades são arquivos FIT comuns e o registro é um JSON legível. O Veloq avisa, porque o arquivo contém a localização da sua casa e trajetos sem corte, e qualquer pessoa com ele consegue ler o seu treino. Escolha esse formato quando outro programa precisar ler o arquivo, e mantenha-o em sigilo.

A página **{{label backup.exportOpenGuide}}** está no site: [abrir uma exportação no computador](/open-export/).

## Qual deles é um backup

Uma exportação não é uma rotina. É uma cópia que você fez num dia. Para uma cópia que se mantém atualizada sozinha, use o [backup automático](../in-five-minutes/).

## Uma coisa a saber sobre a sua casa

Uma exportação é uma cópia completa. Ela não encurta os trajetos. [Deixando a sua casa de fora](../leaving-home-out/) diz quais exportações encurtam.
