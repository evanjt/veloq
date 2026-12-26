---
title: Hvilket tal vinder
description: Hvad der sker, når to kilder har den samme aktivitet eller den samme dags søvn, vægt eller puls.
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Et bibliotek har hver aktivitet én gang, uanset hvordan den kommer, medmindre en kilde navngiver en aktivitet for sig. Det har også hver dags tal én gang, uanset hvor mange kilder der melder dem. Denne side siger, hvordan Veloq afgør, hvad der er hvad, og hvad der forbliver to.

## Én aktivitet, flere kilder

En aktivitet kan nå dig fra intervals.icu, fra en Garmin-nøgle, fra en fil og fra en optagelse på denne telefon. Før en aktivitet fra en af dem gemmes, spørger Veloq, om biblioteket allerede har den.

{{diagram ride-from-several-sources}}

To ting afgør spørgsmålet ud over den reference, en kilde giver sin egen aktivitet:

- En fil skrevet af en enhed har enhedens serienummer og det tidspunkt, filen blev lavet. Hvis en gemt aktivitet har det samme par, er de én aktivitet. Sådan mødes en cykelcomputers egen fil og en kopi af den.
- Ellers afgør starten og sporten. To starter tæller som én, når de ligger inden for {{fact rides.sameStartSeconds}} sekunder af hinanden. En fil, der ikke kan navngive sin sport, matcher enhver sport, men et match på en præcis sport prøves først. For et løft, denne telefon optog, prøves den tid, det kørte, næst, som næste afsnit siger.

Når mere end én gemt aktivitet passer, kobler Veloq intet og gemmer aktiviteten som en række for sig.

En aktivitet, der kommer med i en række, noterer, at denne kilde har den. Hvis kilden senere holder op med at levere aktiviteten, markeres noten som væk, og aktiviteten bliver.

## Løft, matchet efter den tid, de kørte

Et ur og en telefonoptagelse af ét styrkepas starter ofte med minutters mellemrum, fordi den anden startes efter den første. Så når den ene side er et løft, denne telefon optog, prøver Veloq startreglen først og, når den ikke finder nogen række, denne: to løft er ét pas, når de kører samtidig i mindst halvdelen af det korteste.

Reglen dækker styrkepas og ethvert pas uden spor, der falder i styrkefamilien. Den dækker ikke udholdenhedspas, da to pas kan overlappe uden at være ét, så de beholder startreglen alene. Som med startreglen kobles intet, når mere end ét gemt løft passer.

Et par, Veloq ikke finder for dig, kan laves i hånden, fra løftets side. Siden [styrkepas](../../../recording/strength-workouts/) har trinene.

## Hvad der forbliver to

Garmin og intervals.icu navngiver hver en aktivitet én gang. Så når en række allerede har en aktivitet fra en af dem, er en anden aktivitet fra den samme kilde en anden aktivitet og bliver en række for sig. En fil, en telefonoptagelse og et sundhedspas navngiver ikke en aktivitet én gang, så to filer af én aktivitet deler en række.

Telefonens egen upload af et løft til intervals.icu er det løfts kopi og ikke et andet pas ved siden af urets kopi. En telefonoptagelse, atleten har skilt fra sit par, matches aldrig igen af Veloq, fra nogen af siderne, før atleten parrer den i hånden.

## Hvilken kilde gav hvilken del

En aktivitet er ikke én ting. Rækken beholder for hver del, hvilken kilde der gav den: de gemte punkter, prøveserierne (puls, effekt og resten), rundetiderne, de scorede tal, tiden i hver zone, de tal intervals.icu leverede, og øvelsessættene. En del bærer den kilde, der sidst skrev den. Når den samme kilde skriver den igen, ændres intet.

En kilde, der kommer med i en række, tilføjer sin egen reference til den. De dele, den giver, stemples med den kilde, og en del, den ikke giver, beholder den kilde, der gav den.

## Én dag, flere kilder

En wellnessdag kan have tal fra intervals.icu, fra Garmin, fra Health Connect, fra Apple Health og fra importerede filer. Dagen viser hver **gruppe** af tal fra én kilde:

| Gruppe | Prøvet i denne rækkefølge |
|---|---|
| Kondition, træthed, stigningstakt og eFTP | Kun {{label sources.kind.intervals}}, tomt uden den |
| HRV, hvilepuls, søvn, skridt, VO2 max, vægt, kropsfedt | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Ømhed, træthed, stress, humør, motivation | Kun {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Importerede filer kommer sidst, fordi intet opdaterer dem. En kontoeksport tager dine gamle dage med, fra sine oversigter og fra urets egne filer med søvn, HRV, overvågning og vægt, og enhver levende kilde fører stadig på en dag, begge har.

Den første kilde på listen, der har nogen værdi i gruppen, giver hele gruppen. En søvnlængde og en søvnscore kommer derfor aldrig fra forskellige kilder, og en HRV beholder metoden fra den række, den kom fra.

## At ændre rækkefølgen

Med to eller flere tilsluttede kilder lister kontosiden dem og viser **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

Den rækkefølge, du sætter, gælder for hver gruppe, den connector betjener. En connector, du udelader fra listen, følger de listede i standardrækkefølgen. Hvis du sætter **{{label sources.wellnessOrder.useFrom}}** til én connector, går det videre for de målte tal: HRV, hvilepuls, søvn, skridt, VO2 max, vægt og kropsfedt kommer så kun fra den connectors rækker og viser ingen værdi på en dag, den ikke har. Kondition, træthed, stigningstakt, eFTP og scorerne for, hvordan du havde det, ændrer sig ikke. Tal, de andre kilder har, er skjult og ikke slettet.

Når du ændrer rækkefølgen, opdateres hver wellnessdag, og appen siger det, mens den gør det.
