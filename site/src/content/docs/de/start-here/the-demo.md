---
title: Die Demo
description: Eine Beispielbibliothek zum Umschauen, bevor du dich irgendwo anmeldest, und wie du sie wieder verlässt.
sidebar:
  order: 3
translatedFrom: 77d39d5a8a610824cb27401eb505d4805e68c229
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

Noch nicht bereit, einen Login oder einen Haufen Dateien herauszugeben? **{{label login.tryDemo}}** öffnet eine Bibliothek mit Beispielaktivitäten, mit Karten, Diagrammen, Fitnesswerten und einem geplanten Kalender, damit die Bildschirme etwas zu zeigen haben.

Ihre Aktivitäten sind Beispieldaten, die in der App mitgeliefert werden, nicht aus einem Konto. Sie sind relativ zu heute datiert, sodass der Feed aktuell aussieht, wann immer du ihn öffnest.

## Was die Demo ist und was nicht

Sie ist eine Möglichkeit, die App zu sehen. Sie nutzt kein Konto und spricht mit keinem Anbieter. Sie lädt nie etwas hoch und sendet keine Benachrichtigungen. Nichts davon wird behalten: Das Schließen der App beendet sie.

Sie ist kein Sandkasten für deine eigenen Daten. Wenn du auf dem Telefon schon eine Bibliothek mit echten Aktivitäten hast, fragt Veloq vor dem Start der Demo nach, denn sie ersetzt diese Bibliothek. Sag Nein, und nichts ändert sich.

Solange sie läuft, markiert ein Banner **{{label demo.banner}}** sie, mit einer Schaltfläche **{{label settings.leaveDemo}}** für den Moment, in dem du bereit bist.

## Verlassen

Öffne **{{label settings.account}}**, die oberste Zeile des Tabs Einstellungen. Die letzte Karte auf dieser Seite ist **{{label settings.leaveDemo}}**. Sie fragt einmal nach und bringt dich dann zurück zum Anmeldebildschirm.

{{walk settings-account-leave-demo}}

Von dort funktioniert [jeder Weg hinein](../ways-in/). Wenn du dich über der Demo anmeldest, werden die Beispielaktivitäten stillschweigend gelöscht.
