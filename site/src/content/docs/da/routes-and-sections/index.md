---
title: Ruter og strækninger
description: Hvordan Veloq finder de veje, du kører igen og igen, og hvad den bruger dem til.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Du kører de samme veje. Veloq lægger mærke til det.

En **rute** er en hel tur, du har kørt mere end én gang, som søndagsrunden. En **strækning** er et stykke vej inde i dine ture, som du bliver ved med at krydse, som bakken på vej ud af byen. Ruter svarer på "hvordan gik den her aktivitet i forhold til de andre?". Strækninger svarer på "hvordan gik det op ad bakken, hver eneste gang?".

Begge dele regnes ud på din telefon ud fra spor, du allerede har. Der sendes ikke noget nogen steder hen for at finde dem.

## Start her

- [På fem minutter](in-five-minutes/): hvad du kommer til at se, og hvad du skal trykke på.
- [At læse en strækning](reading-a-section/): tiderne, rekorden, tendensen.
- [At rette en strækning](fixing-a-section/): omdøb, trim, slå sammen, slå fra.
- [Når en strækning eller rute ændrer sig](when-a-section-changes/): hvorfor en linje flytter sig, deler sig, slås sammen eller forsvinder, og hvordan du læser det.
- [At følge en rute](following-a-route/): at køre en gemt rute, mens telefonen holder score.

## Detaljerne

Til dig, der vil have metoden og tallene.

- [Sådan findes strækninger](advanced/how-sections-are-found/)
- [Sådan matches ruter](advanced/how-routes-are-matched/)
- [Hvornår en tid er en rekord](advanced/when-a-time-is-a-record/)
- [Justering](advanced/tuning/)
- [Konstanter](advanced/constants/)
