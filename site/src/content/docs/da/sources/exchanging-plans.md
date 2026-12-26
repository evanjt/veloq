---
title: Udveksling af planer med intervals.icu
description: Hvad Veloq modtager fra din intervals.icu-kalender, hvad du kan ændre dér, hvad der sendes, hvad der bliver i Veloq, og hvad der går tabt.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

En intervals.icu-konto har en kalender. Veloq læser hele den, gemmer den på telefonen og viser den ved siden af din egen plan. At sende dine egne poster til den kalender er et separat skridt. Det er slået fra, og intet forlader telefonen til kalenderen, før du slår det til.

## Hvad der modtages

Hver begivenhed i kalenderen modtages, af enhver slags, og hele den gemmes. En almindelig synkronisering læser {{fact sync.calendarDaysBack}} dage tilbage og {{fact sync.calendarDaysOn}} dage frem i fuld udstrækning. En gang om dagen læser den også et indeks over hele kalenderen, så en begivenhed i et hvilket som helst år er med. En begivenhed, der er væk fra intervals.icu, holder op med at blive tegnet fremad, og Veloq beholder dens indhold. På en tidligere dag med en aktivitet tegnes den stadig, markeret **{{label activity.places.status.goneUndated}}**.

Modtagelsen er den samme med kontakten slået til eller fra, og den skriver intet til intervals.icu.

## Hvad hver slags bliver til

| På intervals.icu | I Veloq | Ændres her | Sendes fra Veloq |
|---|---|---|---|
| Workout | Pas | Ja | Ja |
| Race A, B eller C | Løb, med sit bogstav | Ja, også bogstavet | Ja |
| Note | Note på sine dage, eller ugens note | Ord og dage | Ja |
| Holiday | Tid væk over sine dage | Ord og dage | Ja |
| Sick, injured | Markeret syg eller skadet, låst | Nej | Aldrig |
| Target | Ved siden af planlagt og gjort | Nej | Aldrig |
| Season start, plan | Markør, og planens navn på dens uger | Nej | Aldrig |
| Indstillinger for fitness og tærskler | Én linje på dagen | Nej | Aldrig |
| Enhver anden slags | Dens navn og dage | Nej | Aldrig |

En slags markeret "Aldrig" gemmes, som den er modtaget, og ændres ikke af en afsendelse. Alt, hvad Veloq ikke kender, gemmes og vises ikke.

## Hvad du kan ændre på en modtaget begivenhed

På en modtaget begivenhed ændrer **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** og **{{label weekPlan.standInHide}}** kun Veloq. Originalen gemmes, og **{{label weekPlan.standInOriginal}}** sætter den tilbage. Disse valg gemmes på telefonen og er med i dine backups.

Med kontakten slået til kan en ændring af en modtaget begivenhed også gå til intervals.icu. Kun de felter, du har ændret, sendes, og kun hvor intervals.icu lader dig ændre dem:

| Begivenhed | Flyt | Navn | Ord, trin, tid | Slet |
|---|---|---|---|---|
| Lavet af Veloq | Ja | Ja | Ja | Ja |
| Din egen, lavet på intervals.icu | Ja | Ja | Ja | Spørger først |
| Lavet af en anden, ikke låst | Ja | Spørger først | Spørger først | Spørger først |
| Låst dér | Nej | Nej | Nej | Nej |
| Mål, sæson, plan, indstillinger, syg eller skadet | Nej | Nej | Nej | Nej |

Hvor en afsendelse ikke er tilladt, bliver ændringen i Veloq, og dagarket siger hvorfor, for eksempel **{{label planExchange.line.locked}}**.

At slette en modtaget begivenhed på intervals.icu spørger først og siger, at den ikke kan sættes tilbage dér. Sletningen sendes {{fact plan.exchangeUndoSeconds}} sekunder efter trykket, så Fortryd er åben indtil da. Bruges Fortryd, efter den er sendt, vender posten tilbage til Veloq og går til intervals.icu igen som en ny begivenhed.

## Hvad der bliver i Veloq

- En post, du kun markerer i Veloq.
- Et mål, og tid væk, der endnu ikke har en slutning.
- En post uden dag.
- En tidligere post, der ikke fik kryds, da kontakten blev slået til.
- Alt, du ændrede i Veloq, mens kontakten var slået fra, til du sætter kryds ved det eller sender det fra dets dagark.
- En ændring af en modtaget begivenhed, eller en parring, som intervals.icu ikke tager imod.

## At slå det til

Kontakten er **{{label planExchange.switch}}** i gruppen **{{label planExchange.group}}** på **{{label planReminder.pageTitle}}**, og den vises kun med en intervals.icu-konto.

{{walk settings-plan-exchange}}

At slå den til åbner en liste med overskriften **{{label planExchange.listTitle}}**. Den rummer hver post, der endnu ingen begivenhed har på intervals.icu, hver med en boks. Tidligere poster, poster ændret, mens kontakten var slået fra, og parringer lavet før i dag ligger foldet sammen under en række hver, uden kryds. En post, der allerede er på intervals.icu, som efter en gendannelse, bliver knyttet til sin begivenhed og sammenlignet og tælles i én linje.

Det, der sendes for hver post, er dag, sport, ord, tid, distance, trin og note. Enhver, der kan se den kalender på intervals.icu, ser dem. Højst {{fact plan.exchangeDayLimit}} poster går til én dag. Dem ud over det afvises, med begrundelsen på posten.

### De to tilladelser

**{{label planExchange.continue}}** åbner én side på intervals.icu, der beder om to tilladelser sammen.

| Tilladelse | Hvad den er til | Hvis den afvises |
|---|---|---|
| Kalenderskrivning | At sende dine poster og ændringer | Kontakten forbliver slået fra, med én linje, der siger hvorfor. Intet sendes |
| Aktivitetsskrivning | At sende parringer, hvilken aktivitet der besvarede hvilken post | Poster går stadig. Parringer bliver i Veloq, og **{{label planExchange.allow}}** spørger igen |

Når du logger ind, bedes der kun om læseadgang. En personlig API-nøgle har allerede begge tilladelser og viser ingen side. Et login beder aldrig om mindre, end telefonen allerede har.

## Parringer

En parring er din egen erklæring om, at en aktivitet besvarede en post. Den sendes kun, når posten er på intervals.icu, og aktiviteten også er der. En parring lavet før kontakten, eller gendannet, sendes kun, når du satte kryds ved den på listen. En, som intervals.icu allerede har sat anderledes, erstattes aldrig. En parring, du fjerner i Veloq, fjernes ikke på intervals.icu og forbliver fjernet i Veloq.

## Når begge sider ændrer

- Forskellige felter flettes. En ændring på intervals.icu i et felt, du ikke rørte, hentes ind, og dine ændrede felter sendes.
- En tidligere, parret eller låst post ændres aldrig af en kørsel. Dens dagark siger, at den er ændret på intervals.icu, og tilbyder **{{label planExchange.useTheirs}}**.
- Når begge sider ændrede det samme felt, sender Veloq dit og holder deres tilbage. Dagarket viser begge, og **{{label planExchange.useTheirs}}** eller **{{label planExchange.keepMine}}** afgør det.
- Ord, der ikke kan deles op i en note og trin igen byte for byte, bygges aldrig om. De holdes hele.
- Hvor intervals.icu selv regner et felt ud, fx en tid ud fra tidstrin, sender Veloq ikke feltet og henter det ikke tilbage.

## Når en begivenhed er væk fra intervals.icu

En post, hvis begivenhed blev slettet dér, beholder sin plads i Veloq og viser **{{label planExchange.line.removedThere}}**. Den sendes ikke igen, medmindre du vælger **{{label planExchange.sendAgain}}**. Findes mere end {{fact plan.exchangeBrake}} begivenheder væk i én kørsel, stopper kørslen for dem. Intet anvendes, og ét punkt i notifikationspanelet spørger. En sletning, du selv har lavet, tælles for sig og stoppes aldrig.

## At slå det fra

At slå kontakten fra stopper al afsendelse. Veloq spørger, hvad den skal gøre med det, den har sendt:

- **Lad dem blive der.** Begivenhederne bliver på intervals.icu. Hvert link går i tomgang, så når kontakten slås til igen, bliver de knyttet til og sammenlignet, og intet sendes to gange.
- **Fjern dem, Veloq tilføjede.** Veloq sletter de begivenheder efter id og intet andet og slår så fra. Begivenheder lavet andre steder røres aldrig. Statuslinjen tæller ned, hvad der er tilbage at fjerne. Hver post bliver i Veloq i begge tilfælde.

## Efter en gendannelse

Kontakten er slået fra efter en gendannelse, på et nyt bibliotek og under en anden konto. Den nævner den konto, den sender til, og en backup er ikke en konto. Linkene kommer tilbage ubekræftede og uspurgte, så den første kørsel efter en gendannelse sender intet og ændrer ingen begivenhed. Slå kontakten til igen for at vælge, hvad der skal afsted.

## Hvad der går tabt

| Post | På intervals.icu |
|---|---|
| Trin med et pulsmål i slag i minuttet | En procentdel af tærskelpulsen, hvor en er gemt, ellers går trinnet uden sit mål |
| Et mål i enheder, intervals.icu ikke læser | Trinnet går uden det |
| Et trin, der venter på et tryk | Ord |
| En styrketræning | Dens sæt som ord. De forbliver sæt i Veloq |
| Et løbs måltid | En linje i beskrivelsen |
| En tid skrevet ved siden af tidstrin, eller en distance ved siden af tidstrin | Sendes ikke. intervals.icu regner den ud fra trinnene |
| En notelinje, der læses som et trin | Sendes med et punkttegn, så den forbliver ord |

Intet går tabt i Veloq. Posten beholder hvert felt, og dens dagark nævner, hvad der ikke kom over.

## Det ene, der sendes med kontakten slået fra

En optagelse startet fra en modtaget træning sender den trænings nummer med sin upload, så intervals.icu kan parre de to. Det er den eneste skrivning, den kræver ingen ny tilladelse, og den var den samme i 0.4.1.

[Privatlivspolitikken](/privacy/) siger det samme om, hvad der forlader telefonen. For selve posterne, se [Planskærmen](../../fitness/the-plan-screen/).
