---
title: Plannen uitwisselen met intervals.icu
description: Wat Veloq uit je intervals.icu-agenda ontvangt, wat je daar kunt wijzigen, wat er wordt verstuurd, wat in Veloq blijft en wat verloren gaat.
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

Een intervals.icu-account heeft een agenda. Veloq leest die helemaal, bewaart hem op de telefoon en toont hem naast je eigen plan. Je eigen items naar die agenda sturen is een aparte stap. Ze staat uit, en er verlaat niets de telefoon richting de agenda totdat je haar aanzet.

## Wat er wordt ontvangen

Elk evenement in de agenda wordt ontvangen, van elke soort, en alles wordt bewaard. Een gewone synchronisatie leest {{fact sync.calendarDaysBack}} dagen terug en {{fact sync.calendarDaysOn}} dagen vooruit volledig. Eén keer per dag leest ze ook een index van de hele agenda, zodat een evenement in welk jaar dan ook wordt bewaard. Een evenement dat van intervals.icu verdwenen is, wordt niet meer vooruit getekend, en Veloq bewaart de inhoud ervan. Op een voorbije dag met een activiteit wordt het nog wel getekend, gemarkeerd met **{{label activity.places.status.goneUndated}}**.

Ontvangen werkt hetzelfde met de schakelaar aan of uit, en schrijft niets naar intervals.icu.

## Wat elke soort wordt

| Op intervals.icu | In Veloq | Hier te wijzigen | Vanuit Veloq verstuurd |
|---|---|---|---|
| Training | Sessie | Ja | Ja |
| Wedstrijd A, B of C | Wedstrijd, met zijn letter | Ja, de letter ook | Ja |
| Notitie | Notitie op zijn dagen, of de weeknotitie | Woorden en dagen | Ja |
| Vakantie | Tijd weg over zijn dagen | Woorden en dagen | Ja |
| Ziek, geblesseerd | Als ziek of geblesseerd gemarkeerd, vergrendeld | Nee | Nooit |
| Doel | Naast gepland en gedaan | Nee | Nooit |
| Seizoensstart, plan | Markering, en de naam van het plan op zijn weken | Nee | Nooit |
| Fitness- en drempelinstellingen | Eén regel op de dag | Nee | Nooit |
| Elke andere soort | Zijn naam en dagen | Nee | Nooit |

Een soort met "Nooit" wordt bewaard zoals ontvangen en door een verzending niet gewijzigd. Wat Veloq niet kent, wordt bewaard en niet getoond.

## Wat je aan een ontvangen evenement kunt wijzigen

Bij een ontvangen evenement wijzigen **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** en **{{label weekPlan.standInHide}}** alleen Veloq. Het origineel blijft bewaard, en **{{label weekPlan.standInOriginal}}** zet het terug. Deze keuzes staan op de telefoon en zitten in je back-ups.

Met de schakelaar aan kan een wijziging aan een ontvangen evenement ook naar intervals.icu gaan. Alleen de velden die je wijzigde worden verstuurd, en alleen waar intervals.icu ze laat wijzigen:

| Evenement | Verplaatsen | Naam | Woorden, stappen, tijd | Verwijderen |
|---|---|---|---|---|
| Door Veloq gemaakt | Ja | Ja | Ja | Ja |
| Je eigen, gemaakt op intervals.icu | Ja | Ja | Ja | Eerst vragen |
| Door iemand anders gemaakt, niet vergrendeld | Ja | Eerst vragen | Eerst vragen | Eerst vragen |
| Daar vergrendeld | Nee | Nee | Nee | Nee |
| Doelen, seizoen, plan, instellingen, ziek of geblesseerd | Nee | Nee | Nee | Nee |

Waar een verzending niet is toegestaan, blijft de wijziging in Veloq en zegt het dagblad waarom, bijvoorbeeld **{{label planExchange.line.locked}}**.

Een ontvangen evenement op intervals.icu verwijderen vraagt eerst om bevestiging en zegt dat het daar niet kan worden teruggezet. De verwijdering wordt {{fact plan.exchangeUndoSeconds}} seconden na de tik verstuurd, dus Ongedaan maken staat tot dan open. Wordt Ongedaan maken gebruikt nadat het verstuurd is, dan komt het item terug in Veloq en gaat het als nieuw evenement opnieuw naar intervals.icu.

## Wat in Veloq blijft

- Een item dat je alleen in Veloq markeert.
- Een doel, en tijd weg die nog geen einde heeft.
- Een item op geen enkele dag.
- Een voorbij item dat niet was aangevinkt toen je de schakelaar aanzette.
- Alles wat je in Veloq wijzigde terwijl de schakelaar uit stond, tot je het aanvinkt of vanuit zijn dagblad verstuurt.
- Een wijziging aan een ontvangen evenement, of een koppeling, die intervals.icu niet aanneemt.

## Aanzetten

De schakelaar is **{{label planExchange.switch}}** in de groep **{{label planExchange.group}}** van **{{label planReminder.pageTitle}}**, en hij verschijnt alleen met een intervals.icu-account.

{{walk settings-plan-exchange}}

Aanzetten opent een lijst met als kop **{{label planExchange.listTitle}}**. Ze bevat elk item dat nog geen evenement op intervals.icu heeft, elk met een vakje. Voorbije items, items die zijn gewijzigd terwijl de schakelaar uit stond en koppelingen van vóór vandaag zijn opgevouwen onder een rij per soort, niet aangevinkt. Een item dat al op intervals.icu staat, zoals na een herstel, wordt aan zijn evenement gekoppeld en vergeleken, en in één regel geteld.

Per item worden de dag, sport, woorden, tijd, afstand, stappen en notitie verstuurd. Iedereen die die agenda op intervals.icu kan zien, ziet ze. Er gaan hooguit {{fact plan.exchangeDayLimit}} items naar één dag. De rest wordt geweigerd, met de reden bij het item.

### De twee toestemmingen

**{{label planExchange.continue}}** opent één pagina op intervals.icu die om twee toestemmingen tegelijk vraagt.

| Toestemming | Waarvoor | Bij weigering |
|---|---|---|
| Agenda schrijven | Je items en wijzigingen versturen | De schakelaar blijft uit, met één regel die zegt waarom. Er wordt niets verstuurd |
| Activiteiten schrijven | Koppelingen versturen, welke activiteit welk item beantwoordde | Items gaan nog steeds. Koppelingen blijven in Veloq, en **{{label planExchange.allow}}** vraagt opnieuw |

Inloggen vraagt alleen om leestoegang. Een persoonlijke API-sleutel heeft beide toestemmingen al en toont geen pagina. Een aanmelding vraagt nooit om minder dan de telefoon al heeft.

## Koppelingen

Een koppeling is je eigen verklaring dat een activiteit een item beantwoordde. Ze wordt alleen verstuurd als het item op intervals.icu staat en de activiteit daar ook is. Een koppeling van vóór de schakelaar, of een herstelde, wordt alleen verstuurd als je haar in de lijst aanvinkte. Een koppeling die intervals.icu al anders heeft ingesteld, wordt nooit vervangen. Een koppeling die je in Veloq verwijdert, wordt op intervals.icu niet verwijderd, en blijft in Veloq verwijderd.

## Als beide kanten wijzigen

- Verschillende velden worden samengevoegd. Een wijziging op intervals.icu aan een veld dat jij niet aanraakte, wordt binnengehaald, en je gewijzigde velden worden verstuurd.
- Een voorbij, gekoppeld of vergrendeld item wordt nooit door een ronde gewijzigd. Zijn dagblad zegt dat het op intervals.icu is gewijzigd en biedt **{{label planExchange.useTheirs}}** aan.
- Als beide kanten hetzelfde veld wijzigden, verstuurt Veloq het jouwe en houdt het hunne vast. Het dagblad toont beide, en **{{label planExchange.useTheirs}}** of **{{label planExchange.keepMine}}** beantwoordt het.
- Woorden die niet byte voor byte weer in een notitie en stappen te splitsen zijn, worden nooit herbouwd. Ze worden heel vastgehouden.
- Waar intervals.icu een veld zelf uitrekent, zoals een tijd uit getimede stappen, verstuurt Veloq het veld niet en haalt het niet terug binnen.

## Als een evenement van intervals.icu verdwenen is

Een item waarvan het evenement daar is verwijderd, houdt zijn plek in Veloq en toont **{{label planExchange.line.removedThere}}**. Het wordt niet opnieuw verstuurd tenzij je **{{label planExchange.sendAgain}}** kiest. Meer dan {{fact plan.exchangeBrake}} evenementen die in één ronde verdwenen blijken, stoppen de ronde voor die evenementen. Er wordt niets toegepast, en één item in het meldingenpaneel vraagt erom. Een verwijdering die je zelf deed wordt apart geteld en nooit tegengehouden.

## Uitzetten

De schakelaar uitzetten stopt elke verzending. Veloq vraagt wat er met het verstuurde moet gebeuren:

- **Laat ze daar.** De evenementen blijven op intervals.icu. Elke koppeling rust, dus de schakelaar weer aanzetten koppelt en vergelijkt ze en verstuurt niets dubbel.
- **Verwijder de evenementen die Veloq toevoegde.** Veloq verwijdert die evenementen op id en niets anders, en zet dan uit. Elders gemaakte evenementen worden nooit aangeraakt. De statusregel telt af wat er nog te verwijderen is. Elk item blijft hoe dan ook in Veloq.

## Na een herstel

De schakelaar staat uit na een herstel, in een nieuwe bibliotheek en onder een ander account. Hij noemt het account waarnaar hij verstuurt, en een back-up is geen account. De koppelingen komen onbevestigd en ongevraagd terug, dus de eerste ronde na een herstel verstuurt niets en wijzigt geen evenement. Zet de schakelaar weer aan om te kiezen wat er gaat.

## Wat verloren gaat

| Item | Op intervals.icu |
|---|---|
| Stappen met een hartslagdoel in slagen per minuut | Een percentage van de drempelhartslag waar er een is opgeslagen, anders gaat de stap zonder doel |
| Een doel in eenheden die intervals.icu niet leest | De stap gaat zonder |
| Een stap die op een druk wacht | Woorden |
| Een krachttraining | Zijn sets als woorden. In Veloq blijven het sets |
| De doeltijd van een wedstrijd | Een regel in de beschrijving |
| Een tijd naast getimede stappen getypt, of een afstand naast getimede stappen | Niet verstuurd. intervals.icu rekent het uit de stappen |
| Een notitieregel die als stap leest | Verstuurd met een opsommingsteken, zodat hij woorden blijft |

In Veloq gaat niets verloren. Het item houdt elk veld, en zijn dagblad noemt wat niet is overgekomen.

## Het ene dat met de schakelaar uit wordt verstuurd

Een opname die vanuit een ontvangen training is gestart, stuurt het nummer van die training mee met haar upload, zodat intervals.icu de twee kan koppelen. Het is de enige schrijfactie, ze vraagt geen nieuwe toestemming, en ze was in 0.4.1 hetzelfde.

Het [privacybeleid](/privacy/) zegt hetzelfde over wat de telefoon verlaat. Voor de items zelf, zie [het planscherm](../../fitness/the-plan-screen/).
