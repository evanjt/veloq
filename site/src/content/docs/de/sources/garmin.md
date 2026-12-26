---
title: Garmin
description: Deine Garmin-Aktivitäten und Wellness-Daten mit einem Schlüssel aus Garmin Connect lesen, allein oder neben intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Manche Garmin-Aktivitäten erreichen intervals.icu nie, und manche kommen ohne ihre Daten an. Mit einem Garmin-Schlüssel kann Veloq sie direkt von Garmin lesen. Er holt jede Aktivität bis zu deiner ersten zurück, und deine Wellness-Daten.

## Den Schlüssel erstellen

Du erstellst den Schlüssel in Garmin Connect. Das Garmin-Sheet von Veloq verlinkt auf die Seite, nimmt den Schlüssel entgegen, den du einfügst, und sagt sofort, ob Garmin ihn akzeptiert hat, ob er vollständig kopiert wurde und ob er deine Aktivitäten lesen kann. Der Schlüssel bleibt auf dem Telefon und geht nur an Garmin. Nutze ihn im Rahmen der Garmin-Bedingungen.

## Allein oder neben intervals.icu

Er braucht kein intervals.icu-Konto. Wenn du dich zusätzlich bei intervals.icu anmeldest, wird der Schlüssel daneben hinzugefügt und ersetzt intervals.icu nie, sodass dessen Benachrichtigungen und Kalender eingeschaltet bleiben. Aktivitäten, die intervals.icu nicht hat, bleiben in deiner Bibliothek und stehen in deinen Listen, ändern aber nicht die Fitnesswerte. Wenn beide Aktivitäten an denselben Tagen haben, aber fast keine zusammenpassen, warnt die Liste der Quellen, dass jede Aktivität doppelt erscheinen kann.

## Wann aktualisiert wird

Garmin sendet keinen Push. Veloq holt Daten, wenn die App geöffnet wird und beim Aktualisieren sowie im Hintergrund, sodass eine Aktivität von heute Morgen da ist, wenn du die App öffnest, und nicht in der Sekunde, in der sie endet. Der erste Abruf geht in Monatsschritten zurück und kann eine Weile dauern. Du kannst ihn auf seiner Seite unter Hintergrundaufgaben pausieren, und Fortsetzen macht in dem Monat weiter, den er erreicht hat. Eine Pause gilt, bis du sie aufhebst, und Aktualisieren hebt sie nicht auf. Lauf abbrechen beendet den laufenden Durchgang ohne Pause. Lehnt Garmin den Schlüssel ab, bietet die Seite Garmin-Seite öffnen an, wo du ihn ersetzt. Die Einzelheiten stehen in [So funktioniert die Synchronisierung](../advanced/how-sync-works/).

## Entfernen

Wenn du Garmin entfernst, wird der Schlüssel vom Telefon gelöscht, und jede Aktivität, die er gebracht hat, bleibt. Du brauchst einen neuen Schlüssel, um dich wieder zu verbinden, und der alte funktioniert bei Garmin weiter, bis du ihn dort löschst. Eine Aktivität, die du bei Garmin löschst, wird aus Veloq nicht entfernt. Siehe [Eine Quelle entfernen](../removing-a-source/).
