---
title: Routes en secties
description: Hoe Veloq de wegen vindt die je steeds weer rijdt, en wat het ermee doet.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Je rijdt dezelfde wegen. Veloq merkt dat op.

Een **route** is een hele rit die je meer dan eens hebt gedaan, zoals de zondagse ronde. Een **sectie** is een stuk weg binnen je ritten dat je steeds weer kruist, zoals de heuvel op weg de stad uit. Routes beantwoorden "hoe deed deze activiteit het in vergelijking?". Secties beantwoorden "hoe ging ik elke keer die heuvel op?".

Beide worden op je telefoon uitgerekend, uit tracks die je al hebt. Er wordt niets ergens naartoe gestuurd om ze te vinden.

## Hier beginnen

- [In vijf minuten](in-five-minutes/): wat je ziet en waarop je tikt.
- [Een sectie lezen](reading-a-section/): de tijden, het record, de trend.
- [Een sectie herstellen](fixing-a-section/): hernoemen, bijsnijden, samenvoegen, uitzetten.
- [Als een sectie of route verandert](when-a-section-changes/): waarom een lijn verschuift, splitst, samengaat of verdwijnt, en hoe je dat leest.
- [Een route volgen](following-a-route/): een opgeslagen route rijden terwijl de telefoon de score bijhoudt.

## De details

Voor als je de methode en de cijfers wilt.

- [Hoe secties worden gevonden](advanced/how-sections-are-found/)
- [Hoe routes worden herkend](advanced/how-routes-are-matched/)
- [Wanneer een tijd een record is](advanced/when-a-time-is-a-record/)
- [Afstellen](advanced/tuning/)
- [Constanten](advanced/constants/)
