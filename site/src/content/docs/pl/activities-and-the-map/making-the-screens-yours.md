---
title: "Ekrany po twojemu"
description: "Które bloki pokazuje każdy ekran, w jakiej kolejności i jak to zmienić."
sidebar:
  order: 8
translatedFrom: a42044c0268cfb6aba4ce61d2cc015d2da125d95
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/app/sheets/edit-layout.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Nie każdy chce tego samego ekranu. Pływak nie ma pożytku z pasa mocy, a biegacz nie potrzebuje kadencji na każdej karcie kanału. Większość ekranów pozwala wybrać, co pokazują.

## Edytuj ekrany

Otwórz Ustawienia, potem **{{label layout.editScreens}}**. Wybierz ekran, potem włączaj i wyłączaj jego bloki i przesuwaj je w górę lub w dół. **{{label common.done}}** zapisuje, **{{label common.cancel}}** zostawia po staremu, a **{{label layout.reset}}** przywraca domyślne.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Dojdziesz tam także z samego ekranu: z menu przytrzymania karty kanału, z notatki na dole wykresów mówiącej, ile bloków jest ukrytych, a ekrany odcinka, trasy i kondycji mają własne wejście.

Co można edytować:

- Strony **odcinka** i **trasy**: ich bloki. Blok wydajności odcinka zawsze się pokazuje.
- **Kondycja**: jej bloki.
- **Aktywność**: wykresy zawsze się pokazują. Strefy i karty statystyk można włączać i wyłączać, ale ich kolejność się nie zmienia. Trzynaście pasów wykresów jest wyłączonych, dopóki ich nie wybierzesz, a ich kolejność się zmienia.
- **Karta kanału**: dystans, czas i przewyższenie. Czas zawsze się pokazuje.
- **Analizy**: które kategorie się pojawiają. Można je ukryć, ale nie przestawiać.

Kategoria, która niesie sport (rekordy, trendy, trasy, trendy wydajności, nieaktualne rekordy i zmiany odcinków), otwiera stronę z sekcją Sporty. Ma po jednym przełączniku na każdą rodzinę sportów w twojej bibliotece, na początku wszystkie włączone. Wyłączenie rodziny usuwa jej wiersze z tej kategorii i z widżetu Analiz. Biblioteka z jedną rodziną nie pokazuje przełączników.

## Karta podsumowania

Karta u góry kanału ma własną stronę, **{{label settings.summaryCard}}**: czy ją pokazywać, czy pokazywać jej wykres liniowy i jakie liczby niesie. Zobacz [kanał](../the-feed/).
