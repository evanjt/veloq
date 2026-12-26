---
title: "Czym jest Veloq"
description: "Co Veloq robi z twoimi aktywnościami, co przechowuje i gdzie."
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq czyta twoje aktywności i pokazuje je dokładniej niż miejsce, z którego pochodzą. Rysuje je na mapie, liczy czas w każdej strefie i zauważa drogi oraz podjazdy, do których ciągle wracasz. Obciążenie, kondycja, zmęczenie i forma pochodzą z intervals.icu, więc bez konta intervals.icu ich nie zobaczysz.

Cała idea jest prosta: liczby są twoje i mieszkają na twoim telefonie.

## Co przechowuje

Wszystko trafia do **biblioteki**, czyli jednego pliku bazy danych w pamięci samej aplikacji. Są w niej aktywności, samopoczucie, odcinki, ustawienia i obliczenia na nich oparte. Nie ma konta Veloq ani serwera Veloq, który trzymałby twój trening. Hostowane są dwie małe rzeczy: przekaźnik, który kończy logowanie do intervals.icu (trzyma sekret aplikacji, nie twoje dane), oraz tokeny push, dzięki którym powiadomienia znajdują twój telefon.

Odcinki i trasy też są wyliczane na telefonie, z tras, które już masz. Zobacz [trasy i odcinki](../../routes-and-sections/).

## Skąd biorą się aktywności

Bibliotekę można napełnić z więcej niż jednego miejsca i żadne nie jest obowiązkowe:

- **intervals.icu**, najbogatsze źródło. Veloq nie jest z nim powiązany. Przynosi zaplanowany kalendarz, twój profil i jego własne liczby.
- **Klucz Garmina**, dla aktywności z Garmina bez konta intervals.icu.
- **Pliki**, które importujesz: FIT, GPX, TCX i eksporty całych kont.
- **Health Connect** albo **Apple Health**, tam gdzie telefon je oferuje.
- **Nagrywanie** aktywności w samym Veloq.

Następna strona, [sposoby wejścia](../ways-in/), przeprowadzi cię przez wybory.

## Czego potrzebuje

Veloq działa na Androidzie {{fact os.androidMin}} i nowszym oraz na iOS {{fact os.iosMin}} i nowszym.

## Co czytać dalej

Jeśli wolisz najpierw zajrzeć, wypróbuj [demo](../the-demo/). Jeśli wiesz, czego chcesz, przejdź do [sposobów wejścia](../ways-in/).
