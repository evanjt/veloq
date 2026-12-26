---
title: "Health Connect"
description: "Wprowadzanie treningów i samopoczucia z aplikacji na telefonie z Androidem przez Health Connect."
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Na Androidzie Health Connect to miejsce, w którym aplikacje na twoim telefonie zostawiają swoje treningi i dzienne liczby. Veloq czyta z niego jako z jednego źródła, więc aktywność nagrana przez aplikację zegarka albo kolarską może trafić do biblioteki bez konta.

## Dodawanie

Dodaj Health Connect z listy **{{label sources.title}}** na stronie konta, przez **{{label feed.emptyLibrary.addSource}}**. Veloq najpierw pyta, czy zapieczętowane kopie jego danych mogą trafić do twojego magazynu kopii zapasowych, a potem Android pyta, które rodzaje danych udostępnić. Jeśli dostęp nie zostanie dany, strona źródła mówi o tym i wskazuje ustawienia telefonu. Veloq tylko czyta i nie deklaruje zapisu.

{{gallery sources-screen held}}

## Trzydzieści dni, chyba że pozwolisz na więcej

Domyślnie Health Connect udostępnia ostatnie 30 dni. Strona źródła o tym mówi, dopóki to jest limit. Zezwól na dawne dane w ustawieniach telefonu i wróć do Veloq, który odczyta zgodę jeszcze raz, a starsza historia wejdzie.

## Każdy odczyt to zadanie

Dopóki Health Connect jest połączone, lista zadań w Synchronizacji i pobieraniu ma wiersz o nazwie Odczyt twoich danych zdrowotnych. Każdy odczyt to jedno uruchomienie w jej historii, z liczbą aktywności, które dodał, zmienił albo usunął. Jeśli część odczytu dotycząca samopoczucia zawiedzie po tym, jak treningi już przyszły, uruchomienie kończy się jako częściowo wykonane z podaniem powodu, a strona źródła pokazuje ten sam powód.

## Usuwanie treningu

Jeśli usuniesz trening w aplikacji zdrowia, znika też z Veloq, chyba że coś do niego dodałeś. Usunięcie źródła to co innego: każdy trening zostaje.

## Z innymi źródłami

Liczby samopoczucia z dnia mogą pochodzić z Health Connect, gdy intervals.icu i Garmin ich nie mają, i przed Apple Health i plikami. Zobacz [która liczba wygrywa](../advanced/which-figure-wins/) i [usuwanie źródła](../removing-a-source/).
