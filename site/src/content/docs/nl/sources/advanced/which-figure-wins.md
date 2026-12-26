---
title: Welk cijfer wint
description: Wat er gebeurt als twee bronnen dezelfde activiteit hebben, of dezelfde slaap, hetzelfde gewicht of dezelfde hartslag van één dag.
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

Een bibliotheek heeft elke activiteit één keer, hoe hij ook binnenkomt, tenzij een bron een activiteit van zichzelf noemt. Ze heeft ook de cijfers van elke dag één keer, hoeveel bronnen ze ook melden. Deze pagina zegt hoe Veloq beslist wat wat is, en wat dubbel blijft.

## Eén activiteit, meerdere bronnen

Een activiteit kan bij je komen van intervals.icu, van een Garmin-sleutel, uit een bestand en uit een opname op deze telefoon. Voor een activiteit van een van die bronnen wordt opgeslagen, vraagt Veloq of de bibliotheek hem al heeft.

{{diagram ride-from-several-sources}}

Twee dingen beslissen de vraag, naast de verwijzing die een bron aan zijn eigen activiteit geeft:

- Een bestand dat door een apparaat is geschreven draagt het serienummer van het apparaat en het moment waarop het bestand is gemaakt. Heeft een opgeslagen activiteit hetzelfde paar, dan zijn het één activiteit. Zo komen het eigen bestand van een fietscomputer en een kopie ervan bij elkaar.
- Anders beslissen de start en de sport. Twee starts tellen als één als ze binnen {{fact rides.sameStartSeconds}} seconden van elkaar liggen. Een bestand dat zijn sport niet kan noemen past bij elke sport, maar een treffer op een exacte sport wordt eerst geprobeerd. Voor een lift die deze telefoon opnam wordt daarna de tijd waarin hij liep geprobeerd, zoals het volgende deel zegt.

Passen er meerdere opgeslagen activiteiten, dan koppelt Veloq niets en slaat hij de activiteit op als een rij van zichzelf.

Een activiteit die bij een rij komt, legt vast dat deze bron hem heeft. Stopt de bron later met het leveren van de activiteit, dan wordt die vastlegging als verdwenen gemarkeerd en blijft de activiteit staan.

## Liften, gekoppeld op de tijd waarin ze liepen

Een horloge en een telefoonopname van één krachttraining beginnen vaak minuten na elkaar, omdat de tweede pas na de eerste wordt gestart. Dus als een kant een lift is die deze telefoon opnam, probeert Veloq eerst de startregel en, als die geen rij vindt, deze: twee liften zijn één training als ze minstens de helft van de kortste tegelijk liepen.

De regel geldt voor krachttrainingen en elke training zonder track die onder krachtsport valt. Hij geldt niet voor duurtrainingen, want twee sessies kunnen overlappen zonder één te zijn, dus die houden alleen de startregel. Net als bij de startregel wordt er niets gekoppeld als er meerdere opgeslagen liften passen.

Een paar dat Veloq niet voor je vindt, kun je met de hand maken, vanaf de pagina van de lift. De pagina [krachttrainingen](../../../recording/strength-workouts/) heeft de stappen.

## Wat dubbel blijft

Garmin en intervals.icu noemen elke activiteit één keer. Heeft een rij dus al een activiteit van een van hen, dan is een tweede activiteit van dezelfde bron een andere activiteit en blijft hij een eigen rij. Een bestand, een telefoonopname en een gezondheidssessie noemen een activiteit niet één keer, dus twee bestanden van één activiteit delen een rij.

De eigen upload van de telefoon van een lift naar intervals.icu is de kopie van die lift, geen tweede training naast de kopie van het horloge. Een telefoonopname die je van zijn paar hebt losgemaakt, wordt door Veloq nooit meer gekoppeld, van geen van beide kanten, tot je hem met de hand koppelt.

## Welke bron welk deel gaf

Een activiteit is niet één ding. De rij houdt per deel bij welke bron het gaf: de opgeslagen punten, de meetreeksen (hartslag, vermogen en de rest), de rondes, de berekende cijfers, de tijd in elke zone, de cijfers die intervals.icu leverde en de oefensets. Een deel draagt de bron die het het laatst schreef. Schrijft dezelfde bron het opnieuw, dan verandert er niets.

Een bron die bij een rij komt, voegt zijn eigen verwijzing eraan toe. De delen die hij geeft worden met die bron gemerkt, en een deel dat hij niet geeft houdt de bron die het gaf.

## Eén dag, meerdere bronnen

Een welzijnsdag kan cijfers hebben van intervals.icu, van Garmin, van Health Connect, van Apple Health en van geïmporteerde bestanden. De dag toont elke **groep** cijfers van één bron:

| Groep | In deze volgorde geprobeerd |
|---|---|
| Fitness, vermoeidheid, oploopsnelheid en eFTP | Alleen {{label sources.kind.intervals}}, leeg zonder |
| HRV, rusthartslag, slaap, stappen, VO2 max, gewicht, vetpercentage | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Spierpijn, vermoeidheid, stress, stemming, motivatie | Alleen {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Geïmporteerde bestanden komen als laatste, omdat niets ze ververst. Een accountexport brengt je oude dagen mee, uit zijn samenvattingen en uit de eigen slaap-, HRV-, monitoring- en gewichtsbestanden van het horloge, en een live bron blijft voorop op een dag die beide hebben.

De eerste bron in de lijst die een waarde van de groep heeft, geeft de hele groep. Een slaapduur en een slaapscore komen dus nooit van verschillende bronnen, en een HRV houdt de methode van de rij waar hij vandaan kwam.

## De volgorde veranderen

Met twee of meer verbonden bronnen toont de accountpagina ze in een lijst met **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

De volgorde die je instelt geldt voor elke groep die die connector bedient. Een connector die je uit de lijst laat, volgt na de genoemde in de standaardvolgorde. Zet je **{{label sources.wellnessOrder.useFrom}}** op één connector, dan gaat dat verder voor de gemeten cijfers: HRV, rusthartslag, slaap, stappen, VO2 max, gewicht en vetpercentage komen dan alleen uit de rijen van die connector en tonen geen waarde op een dag die hij niet heeft. Fitness, vermoeidheid, oploopsnelheid, eFTP en de scores voor hoe je je voelde veranderen niet. Cijfers die de andere bronnen hebben, worden verborgen, niet gewist.

Een andere volgorde werkt elke welzijnsdag bij, en de app zegt dat terwijl het bezig is.
