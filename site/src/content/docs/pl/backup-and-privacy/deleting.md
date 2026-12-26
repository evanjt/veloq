---
title: "Usuwanie danych"
description: "Wylogowanie, usunięcie biblioteki na tym telefonie i co każde z tego zachowuje."
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Są trzy działania i tylko ostatnie usuwa twoją bibliotekę.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Zdejmuje z biblioteki jedno źródło: intervals.icu, klucz Garmina, zaimportowane pliki albo sklep zdrowia na telefonie. Każda aktywność i liczba, które przyniosło, zostają w bibliotece i nadal liczą się w twoich odcinkach, rekordach i mapie cieplnej. Potwierdzenie nazywa to, co się zatrzymuje, na przykład zaplanowane treningi, wysyłanie i alerty, gdy Veloq jest zamknięty. Usunięcie intervals.icu może też zakończyć dostęp Veloq w intervals.icu, i potwierdzenie o tym mówi.

## {{label settings.signOut}}

Wylogowuje ze źródła, przez które się zalogowałeś. Gdy nie ma podłączonego innego źródła, twoje aktywności, odcinki i ustawienia zostają na telefonie, więc ponowne zalogowanie na to samo konto jest szybkie i działa bez sieci.

Gdy podłączone jest inne źródło, wylogowanie usuwa źródło, przez które się zalogowałeś, tak jak robi to {{label sources.remove}}. Biblioteka zostaje otwarta na pozostałych, a potwierdzenie je nazywa.

## {{label settings.deleteLibrary}}

Wylogowuje i usuwa bibliotekę na tym telefonie. Nie można tego cofnąć. Zanim cokolwiek zrobi, pokazuje listę w czterech częściach:

- co wraca, gdy zalogujesz się ponownie, na przykład aktywności z intervals.icu i odcinki w nich znalezione;
- co jest usuwane na zawsze, na przykład twoje zmiany w aktywnościach, etykiety, progi i strefy, nazwy i edycje odcinków, ustawienia kopii zapasowej, klucz odzyskiwania do kopii, sparowane czujniki, sesje siłowe i połączone przeglądarki;
- co zostaje na telefonie, czyli aktywności, które na nim nagrałeś;
- kopie zapasowe już zapisane w folderze, na serwerze, w Google Drive albo iCloud Drive, które wyczyszczenie zostawia tam, gdzie są. Lista nazywa je tylko wtedy, gdy kopia leży w którymś z tych miejsc.

Przeczytaj środkową część. To ona się liczy. Jeśli chcesz najpierw mieć kopię, potwierdzenie oferuje najpierw kopię zapasową, a potem pyta cię jeszcze raz. Jeśli kopia leży już w folderze, na serwerze, w Google Drive albo iCloud Drive, a nie wpisałeś z powrotem klucza odzyskiwania, żeby ją sprawdzić, potwierdzenie oferuje zamiast tego najpierw **{{label alerts.disconnectAndClearShowKey}}**. Zapisz klucz przed usunięciem, bo telefon go zapomina, a kopia trzymana gdzie indziej otwiera się tylko zapisaną przez ciebie kopią klucza. Żeby zobaczyć, co zawiera kopia i dokąd idzie, zajrzyj do **{{label backup.title}}**.

{{walk settings-backup}}

## Czego to nie sięga

Kopia zapasowa, którą już umieściłeś w folderze, na serwerze, w Google Drive albo iCloud Drive, zostaje tam, gdzie ją położyłeś. Wylogowanie z Google Drive zostawia tam kopie, a Veloq pozostaje na liście połączeń twojego konta Google, dopóki nie usuniesz go tam. Dopiero jego usunięcie albo skasowanie ukrytych danych aplikacji w ustawieniach Dysku usuwa kopie. Usuń je tam, gdzie są.

Dane, które trzymamy, są niewielkie: przekaźnik logowania i token push twojego urządzenia. [Usuń swoje dane Veloq](/delete-data/) mówi, jak poprosić o ich usunięcie.
