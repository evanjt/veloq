---
title: Drempels en zones
description: Aan welke FTP, hartslagen en tempo's Veloq een activiteit toetst, waar elk vandaan komt en waar de zonegrenzen liggen.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq toetst een activiteit aan drempels: je FTP voor vermogen, je drempelhartslag en maximale hartslag voor hartslag, je drempeltempo voor tempo. Deze pagina zegt welk cijfer het neemt en hoe de zones daaruit worden gesneden.

De cijfers komen uit je bronnen. Je ziet ze onder {{label settings.groupCollects}} in Instellingen, bij **{{label thresholds.title}}**. Het scherm is alleen-lezen. Wil je een waarde veranderen, doe dat dan bij de bron.

{{walk settings-thresholds}}

## Welk cijfer wordt gebruikt

Een cijfer wordt gelezen voor de dag van de activiteit, niet voor vandaag. Voor één activiteit en één cijfer neemt Veloq het eerste hiervan dat er een heeft:

1. De bronnen van de bibliotheek, op volgorde. De standaardvolgorde is intervals.icu, Garmin, geïmporteerde bestanden, de telefoon, Health Connect en Apple Health. Stel je een volgorde voor welzijnsconnectoren in, dan [komt die eerst](../../../sources/advanced/which-figure-wins/).
2. De nieuwste welzijnsdag, voor rusthartslag en gewicht.

intervals.icu dateert je FTP, drempelhartslag en maximale hartslag naar de activiteiten die het scoorde. Voor een dag tussen twee ervan geeft het het cijfer van de nieuwere die op of voor die dag valt. Vanaf zijn nieuwste geeft het zijn sportinstellingen. Voor een dag vóór de eerste ervan antwoordt eerst het cijfer dat een andere bron tot die dag gaf. Een oudere activiteit van Garmin of uit een bestand wordt dus getoetst aan de FTP waarop ze is gedaan, niet aan die van nu.

Heeft niets hiervan er een, dan is het cijfer leeg. Veloq schat geen drempel uit je activiteiten, dus een cijfer dat geen bron geeft wordt nooit ingevuld.

Hartslagzones op een activiteit zonder maximum van ergens anders gaan uit van {{fact thresholds.assumedMaxHr}} bpm, en de kaart zegt dat het dat deed.

### Waar elke waarde staat

Elke rij op het scherm geeft de waarde en de bron die antwoordde. Geeft meer dan één bron een waarde, dan staan de andere naast de eerste. Een cijfer dat geen bron geeft toont geen waarde.

## De zones

Zonegrenzen komen uit de sportinstellingen in intervals.icu, en waar die ontbreken uit deze standaardwaarden.

| Zones      | Bovengrenzen                    | Als deel van       |
| ---------- | ------------------------------- | ------------------ |
| Vermogen   | {{fact zones.power}}, dan open  | FTP                |
| Hartslag   | {{fact zones.heartRate}}        | Maximale hartslag  |
| Tempo      | {{fact zones.pace}}, dan open   | Drempelsnelheid    |
