---
title: "Demo"
description: "Przykładowa biblioteka do oglądania, zanim gdziekolwiek się zalogujesz, i jak z niej wyjść."
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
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

Nie masz jeszcze ochoty oddawać loginu ani góry plików? **{{label login.tryDemo}}** otwiera bibliotekę przykładowych aktywności, z mapami, wykresami, liczbami kondycji i zaplanowanym kalendarzem, żeby ekrany miały co pokazać.

Aktywności to dane przykładowe zapakowane w aplikację, nie z żadnego konta. Są datowane względem dzisiaj, więc kanał wygląda na świeży, kiedy tylko go otworzysz.

## Czym demo jest, a czym nie

To sposób, żeby zobaczyć aplikację. Nie używa konta i nie rozmawia z żadnym dostawcą. Niczego nie wysyła i nie wysyła powiadomień. Nic z niego nie zostaje: zamknięcie aplikacji kończy sprawę.

To nie jest piaskownica na twoje własne dane. Jeśli na telefonie jest już biblioteka z prawdziwymi aktywnościami, uruchomienie dema najpierw poprosi o potwierdzenie, bo zastępuje tę bibliotekę. Powiedz nie, a nic się nie zmieni.

Dopóki działa, oznacza je baner **{{label demo.banner}}**, z przyciskiem **{{label settings.leaveDemo}}** na chwilę, gdy będziesz gotowy.

## Wychodzenie

Otwórz **{{label settings.account}}**, górny wiersz karty Ustawienia. Ostatnia karta na tej stronie to **{{label settings.leaveDemo}}**. Raz poprosi o potwierdzenie, a potem zabierze cię z powrotem na ekran logowania.

{{walk settings-account-leave-demo}}

Stąd działa [każdy sposób wejścia](../ways-in/). Zalogowanie się na demo po cichu sprząta przykładowe aktywności.
