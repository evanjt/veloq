---
title: "Apple Health"
description: "Wprowadzanie treningów i, jeśli zechcesz, samopoczucia z Apple Health na iPhonie."
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Na iPhonie Apple Health to osobne źródło. Trzyma treningi z twojego zegarka i z innych aplikacji, a Veloq wczytuje je do biblioteki razem z trasami, tętnem, mocą, kadencją, prędkością i dystansem.

## Dodawanie

Dodaj Apple Health z listy **{{label sources.title}}** na stronie konta, przez **{{label feed.emptyLibrary.addSource}}**. Veloq pyta, zanim zapyta telefon: zapieczętowane kopie twoich danych z Apple Health mogą trafić do wybranego przez ciebie magazynu kopii zapasowych i nic tam nie da się odczytać bez klucza kopii. Potem telefon pyta, które rodzaje danych udostępnić. Możesz pozwolić na mniej, a Veloq czyta tylko to, na co pozwolisz.

{{gallery sources-screen held}}

## Samopoczucie to drugi przełącznik

Treningi przychodzą ze źródłem. Samopoczucie, czyli tętno spoczynkowe, HRV, sen, waga i kroki, to przełącznik na stronie źródła, bo wielu ludzi już ma je z Garmina albo intervals.icu. Gdy jest włączony, Apple Health jest jednym ze źródeł, z których dzień samopoczucia może wziąć liczbę, w rankingu po intervals.icu, Garminie i Health Connect. [Która liczba wygrywa](../advanced/which-figure-wins/) ma kolejność.

## Każdy odczyt to zadanie

Dopóki Apple Health jest połączone, lista zadań w Synchronizacji i pobieraniu ma wiersz o nazwie Odczyt twoich danych zdrowotnych. Każdy odczyt to jedno uruchomienie w jej historii, z liczbą aktywności, które dodał, zmienił albo usunął. Jeśli część odczytu dotycząca samopoczucia zawiedzie po tym, jak treningi już przyszły, uruchomienie kończy się jako częściowo wykonane z podaniem powodu, a strona źródła pokazuje ten sam powód.

## Usuwanie treningu

Veloq czyta i niczego nie zapisuje z powrotem. Jeśli usuniesz trening w aplikacji zdrowia, znika też z Veloq, chyba że coś do niego dodałeś. Usunięcie źródła to co innego: każdy trening zostaje.

Zobacz [usuwanie źródła](../removing-a-source/).
