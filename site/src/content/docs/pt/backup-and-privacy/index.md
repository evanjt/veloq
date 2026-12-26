---
title: Backup e privacidade
description: Manter sua biblioteca segura, levá-la para outro telefone, tirá-la do app e apagá-la.
sidebar:
  order: 1
translatedFrom: 9ad05c09df70194a918a457bf33e5f1ba6648bbf
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

Sua biblioteca mora no seu telefone, então o telefone é a única cópia até você fazer outra. Este tópico mostra como fazer uma, como recuperá-la, como tirá-la do app e como apagá-la.

Nada aqui exige uma conta conosco. Nós não guardamos o seu treino. O lugar para onde um backup vai é o que você escolhe.

## Comece por aqui

- [Em cinco minutos](in-five-minutes/): a tela Backup e restauração, e a única coisa que ela pede de você primeiro.
- [A chave de recuperação](recovery-key/): o que é, onde guardar e o que acontece sem ela.
- [Mudando para outro telefone](moving-phones/): trazendo sua biblioteca de volta.
- [Se o seu telefone for perdido](if-your-phone-is-lost/): o que desligar, e em que ordem, quando o telefone sumiu.
- [Exportando seus dados](exporting/): um arquivo que você pode guardar, abrir no computador ou entregar a alguém.
- [Deixando a sua casa de fora](leaving-home-out/): manter o lugar onde você mora fora de um trajeto compartilhado.
- [Apagando seus dados](deleting/): sair da conta e apagar a biblioteca.
- [O certificado de um servidor doméstico](home-server-certificate/): confiar no certificado de um servidor WebDAV ou Nextcloud em casa.
- [Quando algo dá errado](when-something-goes-wrong/): as mensagens que um backup pode dar e o que cada uma significa.
