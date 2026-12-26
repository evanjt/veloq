---
title: "Kopia zapasowa i prywatność"
description: "Dbanie o bezpieczeństwo biblioteki, przenoszenie jej na inny telefon, wyjmowanie i usuwanie."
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

Twoja biblioteka mieszka na telefonie, więc telefon to jedyna kopia, dopóki nie zrobisz drugiej. Ten temat mówi, jak ją zrobić, jak ją odzyskać, jak ją wyjąć i jak usunąć.

Nic tu nie wymaga konta u nas. Nie trzymamy twojego treningu. Miejsce, do którego trafia kopia, wybierasz ty.

## Zacznij tutaj

- [W pięć minut](in-five-minutes/): ekran Kopia zapasowa i przywracanie i jedna rzecz, o którą prosi najpierw.
- [Klucz odzyskiwania](recovery-key/): czym jest, gdzie go trzymać i co się dzieje bez niego.
- [Przenosiny na inny telefon](moving-phones/): odzyskanie biblioteki.
- [Jeśli telefon zginie](if-your-phone-is-lost/): co wyłączyć i w jakiej kolejności, gdy telefonu nie ma.
- [Eksport danych](exporting/): plik, który możesz zachować, otworzyć na komputerze albo komuś dać.
- [Pomijanie domu](leaving-home-out/): trzymanie miejsca, w którym mieszkasz, poza udostępnianym śladem.
- [Usuwanie danych](deleting/): wylogowanie i wyczyszczenie biblioteki.
- [Certyfikat serwera domowego](home-server-certificate/): zaufanie certyfikatowi serwera WebDAV lub Nextcloud w domu.
- [Gdy coś pójdzie nie tak](when-something-goes-wrong/): komunikaty, które może dać kopia zapasowa, i co każdy znaczy.
