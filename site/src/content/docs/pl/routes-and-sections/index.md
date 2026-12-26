---
title: "Trasy i odcinki"
description: "Jak Veloq znajduje drogi, którymi jeździsz w kółko, i co z nimi robi."
sidebar:
  order: 1
translatedFrom: ff3547f94807a8dbf2445dd309441f3c779304f2
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Jeździsz tymi samymi drogami. Veloq to zauważa.

**Trasa** to całe wyjście, które zrobiłeś więcej niż raz, jak niedzielna pętla. **Odcinek** to kawałek drogi w twoich wyjściach, który ciągle przecinasz, jak wzgórze na wyjeździe z miasta. Trasy odpowiadają na „jak wypadła ta aktywność?”. Odcinki odpowiadają na „jak mi poszło na tym wzgórzu, za każdym razem?”.

Jedno i drugie jest liczone na twoim telefonie, z tras, które już masz. Nic nie jest nigdzie wysyłane, żeby je znaleźć.

## Zacznij tutaj

- [W pięć minut](in-five-minutes/): co zobaczysz i co stuknąć.
- [Czytanie odcinka](reading-a-section/): czasy, rekord, trend.
- [Poprawianie odcinka](fixing-a-section/): zmiana nazwy, przycinanie, łączenie, wyłączanie.
- [Podążanie za trasą](following-a-route/): jazda zapisaną trasą, podczas której telefon liczy punkty.

## Szczegóły

Na wypadek, gdy chcesz poznać metodę i liczby.

- [Jak znajdowane są odcinki](advanced/how-sections-are-found/)
- [Jak dopasowywane są trasy](advanced/how-routes-are-matched/)
- [Kiedy czas jest rekordem](advanced/when-a-time-is-a-record/)
- [Dostrajanie](advanced/tuning/)
- [Stałe](advanced/constants/)
