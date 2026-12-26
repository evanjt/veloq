---
title: "Krzywe i najlepsze wysiłki"
description: "Krzywe mocy i tempa na stronie Wydajność oraz ekran najlepszych wysiłków, który wylicza twoje rekordy."
sidebar:
  order: 6
translatedFrom: 10910d9d7506f405ea98b69f01b2b2ff72b47c48
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
---

Strona {{label fitnessScreen.places.performance}} odpowiada na pytanie „jaki jest mój najlepszy wynik?”, dla każdej długości wysiłku naraz.

{{walk tab-fitness}}

## Krzywa

Wybierz sport i zakres. **{{label stats.powerCurve}}** (kolarstwo) rysuje twoją najlepszą moc dla każdego czasu trwania, od kilku sekund do paru godzin, wzdłuż dołu. Krótkie wysiłki są po lewej, długie po prawej, więc dobry sprinter i dobry specjalista od jazdy na czas mają linie o innym kształcie. Przełącz na waty na kilogram, jeśli Veloq zna twoją wagę.

Bieganie ma **{{label stats.paceCurve}}** tak samo, z dystansem zamiast czasu trwania, a pływanie ma własną. Stuknij punkt, żeby otworzyć aktywność, która go ustanowiła.

Na krzywej siedzą dwie rzeczy:

- Przerywana **linia FTP**, podpisana „FTP setting”. Czyta FTP z ustawień sportu w twoim intervals.icu.
- **Model**, z mocą krytyczną (CP) i W' (D' dla biegania). To modele intervals.icu, pokazywane tylko tam, gdzie ono podaje krzywą. Veloq nie dopasowuje żadnego własnego, więc krzywa policzona na telefonie pokazuje twoje najlepsze wyniki i żadnego modelu.

Wykres mówi wprost, gdy krzywa została policzona na telefonie z twoich własnych aktywności.

**Szacowane FTP** (eFTP) to liczba podana przez intervals.icu i bez niego jest pusta.

Dla biegania przełącznik **tempa skorygowanego o nachylenie** podmienia krzywą z intervals.icu. Veloq nie liczy własnej, więc bez intervals.icu nie ma czego pokazać.

## Najlepsze wysiłki

Stuknij puchar u góry karty Kondycja, żeby otworzyć **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Wybierz okres (od tygodnia do całego czasu), a dostaniesz kartę dla każdego sportu:

- **Kolarstwo:** od 5 sekund do 2 godzin. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Bieganie:** od 400 m do maratonu, z milą i półmaratonem. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Pływanie:** od 100 m do 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Kolarstwo zaczyna od watów, bieganie i pływanie od czasu. Wiersz otwiera aktywność, która go ustanowiła. Sport, którego twoja biblioteka nigdy nie miała, nie dostaje karty: biegacz widzi samo bieganie, a kolarstwo pojawia się, gdy jakaś jazda niesie moc. Biblioteka bez żadnego z nich pokazuje zamiast tego jedną linię.

Najlepszy wynik, który jest nowy od twojej ostatniej wizyty, jest oznaczony: puchar się świeci, chip okresu jest wyróżniony, wartość w jego wierszu świeci na złoto, a data przybiera kolor rekordu. Czytnik ekranu w tym wierszu słyszy „{{label common.newBest}}”. Linia pod chipami czyta „{{label bestEffortsScreen.newSince_other}}” ze sportami, które mają taki wynik, albo „{{label bestEffortsScreen.nothingNew}}”. Najlepszy wynik jest nowy tylko wtedy, gdy teraz trzyma go inna aktywność, ta aktywność zaczęła się w ciągu tygodnia od twojej ostatniej wizyty albo później, a jej liczba bije tę, którą widziałeś. Starsza historia, która dociera na telefon później, nie jest oznaczana, a najlepszy wynik, który wychodzi z okna, liczba policzona wyżej albo okno, które się opróżnia, nie obniżają liczby, którą widziałeś.

Eksperymentalną kartę **{{label bestEffortsScreen.climbingBests}}** można włączyć w funkcjach eksperymentalnych. Zobacz [funkcje eksperymentalne](../../data/advanced/experimental-features/).

## Szczegóły

[Krzywe mocy i tempa](../advanced/power-and-pace-curves/) podają dopasowanie, okna i dzienne eFTP.
