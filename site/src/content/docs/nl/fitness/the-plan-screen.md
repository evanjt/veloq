---
title: Het scherm Plan
description: Eén week van je plan naast wat je deed, hoe je hem opent en hoe je iets aan de week toevoegt of een andere kopieert.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Het plan voor een week staat op de tab Fitness als de kaart **{{label weekPlan.title}}**. Het scherm **{{label plan.title}}** is dezelfde week op volle grootte, met wat je gepland had naast wat je deed.

## Hoe kom je er

Twee wegen leiden erheen:

- **{{label plan.open}}**, onderaan de kaart **{{label weekPlan.title}}**. Het opent de week die de kaart toont, dus blader de kaart eerst naar een andere week en het scherm volgt.
- **{{label plan.title}}** in het menu bovenaan de tab Fitness. Het opent deze week.

{{walk fitness-plan}}

## De drie cijfers

Bovenaan het scherm, onder de data van de week:

- **{{label plan.planned}}** is de geplande tijd bij elkaar opgeteld, met hoeveel regels een tijd hadden om op te tellen (een bijschrift onder het cijfer luidt bijvoorbeeld „3 van 4 met tijd”). Een regel zonder tijd telt nog steeds als regel, hij voegt alleen niets toe.
- **{{label plan.done}}** is de tijd van elke activiteit in de week, **{{label plan.allActivities}}**, gepland of niet.
- **{{label plan.target}}** is het doel voor de week. Een tijddoel voor alle sporten staat als tijd. Elke andere set doelen toont hoeveel er zijn, en een week zonder doelen toont een streepje.

Een streepje ergens op het scherm betekent dat geen bron dat cijfer gaf. Veloq vult het niet in met een gok.

## De weeknotitie

**{{label plan.weekNote}}** toont de eerste notitie van je plan op de week, of een streepje als er geen is.

## De dagen

Elke dag van de week heeft een rij, en een dag met meerdere regels heeft er meerdere. Een regel toont zijn sport, zijn naam en twee kolommen, **{{label plan.columnPlanned}}** en **{{label plan.columnDone}}**. Tik op een regel om zijn dag te openen.

Op het dagblad heeft een regel waarvan de opname zijn stappen volgde ook één rij per stap, gepland naast gedaan, in de eigen woorden van de stap. Een stap die de opname nooit bereikte, luidt **{{label activityDetail.planSteps.notReached}}**. Er wordt niets gescoord, afgevinkt of gekleurd.

Een dag zonder plan toont een plus. Tik erop om een regel aan die dag toe te voegen. Regels zonder dag staan aan het eind onder **{{label weekPlan.anyDay}}**.

Als de dag van een regel voorbij is en er geen activiteit aan is gekoppeld, toont de kolom gedaan een streepje, dat wordt voorgelezen als **{{label plan.noActivityPaired}}**. Een regel die nog komt, toont daar nog niets.

Open een dag en elke regel krijgt een klein tabelletje, **{{label weekPlan.planned}}** links en **{{label weekPlan.done}}** rechts, zonder verschil, percentage of kleur ertussen. De rijen zijn **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** en **{{label metrics.trainingLoad}}**, daarna één rij per oefening bij een krachttraining, met de geplande sets naast de sets die je noteerde. Een cijfer dat geen bron gaf, is een streepje, nooit een gok. Een regel zonder plan laat de kolom gepland vallen.

**{{label plan.otherActivities}}** telt wat je deed en geen regel opeiste. Tik erop om ze te openen.

Een open training van deze week heeft naast **{{label weekPlan.start}}** **{{label weekPlan.placesRow}}**. Dat opent je eigen routes en secties die binnen 25 km beginnen <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, de best passende voor die training eerst, hooguit tien. Elke rij is één regel: naam, lengte, hoe ver weg en waarom hij past, met de geplande waarde naast die van de plek. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** en **{{label weekPlan.placesClimbs}}** beperken de lijst tot secties van die soort. Het blad openen vraagt nooit om je locatie. Het gebruikt een positie die de telefoon al heeft, anders kijkt het rond waar je meestal start, en zegt welke. **{{label weekPlan.placesNearMe}}** verschijnt als er geen positie is gebruikt, en alleen die tik mag erom vragen. **{{label weekPlan.startHere}}** op een routerij opent Opnemen voor die training met de route al gevolgd, en de routelijst van Opnemen opent dan met **{{label recording.routeOverlay.fitsPlan}}**. Een sectierij heeft zo'n knop niet, want een sectie volg je niet op de telefoon.

Dinsdag al besloten waar je zaterdag de heuvelherhalingen doet? **{{label weekPlan.placeChoose}}** op een rij houdt die route of sectie bij de training, en het dagblad toont dan de naam waar **{{label weekPlan.placesRow}}** stond. **{{label weekPlan.start}}** op een training met een gekozen route opent Opnemen met die route al gevolgd. De gekozen rij leest **{{label weekPlan.placeClear}}**, wat de keuze weghaalt. Elke wijziging heeft een Ongedaan maken. De keuze hoort bij je plan, dus ze gaat in elke back-up en komt terug met een herstel. Een sectie die later wordt gepensioneerd, of een route die opnieuw wordt gegroepeerd, verdwijnt gewoon uit beeld en komt terug als de detectie hem terugbrengt.

## Wedstrijden

Een wedstrijd draagt zijn letter in woorden: **{{label weekPlan.raceNoLetter}}**, dan A, B of C, op de week, op zijn dag en in de weken. Een wedstrijd zonder letter zegt alleen **{{label weekPlan.raceNoLetter}}**.

Tik op een wedstrijd om zijn eigen blad te openen in plaats van zijn dag. Het telt af naar de startlijn vanaf je eigen vandaag: een aantal dagen vooruit, **{{label plan.race.today}}** op de dag zelf en **{{label plan.race.past}}** zodra hij voorbij is. Daaronder staan **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** en **{{label plan.race.finish}}**, elk met een streepje als plaatshouder tot er iets te tonen is, en je notitie als je er een schreef.

**{{label plan.race.finish}}** is de kloktijd van de activiteiten die aan de wedstrijd zijn gekoppeld, stops meegeteld. Een wedstrijd in delen, zeg zwemmen, fietsen en lopen, telt zijn delen op en toont elk onder **{{label plan.race.legs}}**. Heeft een deel geen kloktijd, dan blijft de eindtijd leeg in plaats van geraden.

Vanaf het blad:

- **{{label weekPlan.start}}** begint de opname, bij een wedstrijd van deze week waaraan nog niets is gekoppeld.
- **{{label weekPlan.chooseActivity}}** koppelt er een activiteit aan die je al deed.
- **{{label weekPlan.edit}}** opent een eigen wedstrijd in de editor. Een wedstrijd uit een bron verandert alleen daar.
- **{{label plan.race.weeksBefore}}** opent de weken met de week van de wedstrijd onderaan, zodat de opbouw erboven staat.

De eerstvolgende wedstrijd staat ook bovenaan de lijst met weken. Tik erop om hetzelfde blad te openen.

## Een regel verplaatsen en kopiëren

Houd een eigen regel ingedrukt om zijn menu te openen: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** en **{{label weekPlan.remove}}**. Een schermlezer noemt dezelfde keuzes als acties van de rij. Een regel uit een bron heeft geen menu. Een training van intervals.icu kun je vanaf zijn dag wel alleen in Veloq wijzigen, zoals de volgende sectie zegt.

**{{label weekPlan.pickDay}}** en **{{label weekPlan.copyTitle}}** openen een blad met een week om doorheen te bladeren en de dagen ervan. Het blad zegt wat er op de dag terechtkomt, en hoeveel kopieën nieuw zijn en hoeveel al overeenkomen met een regel daar, voordat je bevestigt. Een verplaatsing of kopie die een week te vol zou maken, wordt helemaal geweigerd.

## Trainingen van intervals.icu

Een training die je coach of een trainingsplan op intervals.icu zette, hoort bij intervals.icu, dus Veloq wijzigt hem daar niet. Open zijn dag en je kunt hem toch buigen naar de week die je echt hebt, alleen in Veloq:

- **{{label weekPlan.standInMove}}** zet hem op een andere dag. De intervallen van donderdag kunnen die van zaterdag worden.
- **{{label weekPlan.standInChange}}** wijzigt zijn naam, tijd, starttijd of beschrijving.
- **{{label weekPlan.standInHide}}** haalt hem uit de week.

Onder de training zegt een regel wat er gebeurde, zoals „Changed in Veloq. intervals.icu still has Tuesday.” **{{label weekPlan.standInOriginal}}** haalt je wijziging weg en toont de training zoals intervals.icu hem heeft. Elk van deze heeft zijn eigen Ongedaan maken, en een verborgen training komt ermee terug.

Een gewijzigde training telt één keer mee in de cijfers van de week, op de dag waar je hem neerzette. Een verborgen training telt in geen enkele mee. Je wijziging blijft bewaard in Veloq en in de back-up. Zolang je plan niet gelijk wordt gehouden met intervals.icu, wordt hij daar nooit heen gestuurd. De beschrijving die je ziet is die van de coach met jouw bewerking eroverheen, nooit een ingekorte kopie.

### Als je plan gelijk wordt gehouden

Met **{{label planExchange.switch}}** aan, op de pagina Trainingsplan, luiden de knoppen **{{label weekPlan.exchangeMove}}** en **{{label weekPlan.exchangeChange}}**, en de wijziging gaat naar intervals.icu en verschijnt ook meteen hier. Verbergen blijft in Veloq.

Met de schakelaar aan biedt de dag van een ontvangen training ook **{{label planExchange.deleteAction}}**. Het vraagt eerst, onder **{{label planExchange.deleteTitle}}**, want intervals.icu kan een verwijderde training niet terugzetten, en iemand anders kijkt er daar misschien naar. **{{label planExchange.deleteConfirm}}** verbergt de training hier meteen en toont een paar seconden een Ongedaan maken. Maak je het binnen die tijd ongedaan, dan wordt er niets verstuurd. Is de tijd om, dan verwijdert Veloq de training op intervals.icu, en blijft hij hier voorgoed verborgen. **{{label common.cancel}}** schrijft niets.

Weigert intervals.icu het, dan blijft de training op je kalender, verschijnt hier weer, en zegt het meldingenpaneel het. Een training die daar al weg was, is gewoon weg.

Een verwijdering die nog openstaat, wordt niet in een back-up bewaard.

Veloq leest het evenement net voor het versturen opnieuw en verstuurt alleen de velden die je wijzigde. Een verplaatsing stuurt de nieuwe start en het nieuwe einde samen, met hetzelfde aantal dagen. Een hernoeming stuurt de naam. Tags, kleur, bijlagen en de rest van de beschrijving van de coach blijven zoals ze zijn. Zodra intervals.icu antwoordt met je wijziging, toont de training zich zoals intervals.icu hem heeft.

Als iemand hetzelfde veld sindsdien op intervals.icu wijzigde, wordt er niets verstuurd. De regel onder de training zegt dat hij aan beide kanten is gewijzigd, en jij kiest **{{label planExchange.useTheirs}}** of **{{label planExchange.keepMine}}**. Een training die iemand anders maakte, vraagt eerst voordat zijn naam of beschrijving daar wijzigt, omdat die persoon hem ook ziet.

Sommige dingen blijven in Veloq, en de regel zegt het:

- Een training die zijn bron vergrendelt. De knoppen houden hun namen met „alleen Veloq”.
- Een bewerking van de beschrijving als de beschrijving sindsdien op intervals.icu is gewijzigd. Je andere wijzigingen gaan wel mee.
- Stappen die je verving, want op intervals.icu leven de stappen in de beschrijving.
- Een wijziging die intervals.icu weigert. Ze wordt niet opnieuw geprobeerd tot je erom vraagt.

Een wijziging die je maakte terwijl het gelijkhouden uit stond, of die terugkwam met een herstel, wordt niet vanzelf verstuurd. Haar dag biedt **{{label planExchange.sendChange}}**.

Wijzigt intervals.icu de training daarna, dan zegt de regel eronder het. Een opname die is gestart vanuit een gewijzigde training, is niet gekoppeld aan het evenement op intervals.icu, want wat je deed is niet meer wat er gepland was.

Markeringen voor ziekte en blessure worden getoond zoals ontvangen en kunnen niet worden gewijzigd of verborgen.

## Als je regel en een ontvangen regel dezelfde sessie zijn

Je plande zelf een training en je coach zette dezelfde training op intervals.icu. Open de dag van je eigen regel en **{{label weekPlan.sameAsPick}}** toont de ontvangen sessies van de week. Kies er een en de twee worden als één getekend: jouw regel, met de regel „Hetzelfde als de sessie en haar naam op intervals.icu” eronder, die de activiteit neemt die op een van beide antwoordde. Er wordt niets naar intervals.icu verstuurd en er verschuift geen tekst.

**{{label weekPlan.notTheSame}}** neemt het woord terug, en beide regels worden weer apart getekend. Elk heeft zijn eigen Ongedaan maken. Het woord blijft bewaard in Veloq en in de back-up. Markeringen voor ziekte en blessure worden nooit aangeboden.

## Een sessie herhalen

Onder **{{label weekPlan.more}}** op het regelblad maakt **{{label weekPlan.repeats}}** van een sessie een reeks. Kies **{{label weekPlan.repeatEveryWeek}}** of **{{label weekPlan.repeatEverySecond}}**, vink extra weekdagen aan en stel het aantal weken in. Het blad noemt hoeveel regels het toevoegt en de datum van de laatste, en een herhaling die een week te vol zou maken, wordt helemaal geweigerd.

Elke regel in een reeks is zijn eigen regel, met zijn eigen training, dus een wijziging van één verandert de rest nooit tenzij je erom vraagt. Bij een regel uit een reeks is **{{label weekPlan.scopeOne}}** de standaard voor een bewerking, een verplaatsing en een verwijdering. **{{label weekPlan.scopeLater}}** raakt de regel en elke latere, en zegt eerst hoeveel er veranderen. Eerdere regels blijven zoals ze waren.

## Een week kopiëren

**{{label weekPlan.copy}}** neemt de regels van een eerdere week, wat je er echt in deed, of de sessies en gedateerde notities die intervals.icu ervoor plande, en voegt ze toe aan de week op het scherm. Blader bovenaan het blad naar een andere week om ze daaraan toe te voegen, wat de sessies en gedateerde notities van de hele bronweek kopieert. Een geplande sessie wordt gekopieerd zoals je hem hier ziet, ook gewijzigd of verborgen in Veloq, met zijn sport, naam, tijd, afstand en dag. Zijn stappen worden niet gekopieerd. Zonder intervals.icu-account wordt de keuze niet aangeboden.

## Een week verplaatsen

**{{label weekPlan.moveWeekTitle}}**, in het menu bovenaan, verplaatst alles wat je in de week op het scherm schreef naar de week waarheen je bladert, maar niet de regels waarop al een activiteit antwoordde.

## Het plan gelijk houden met intervals.icu

Met een intervals.icu-account heeft de pagina **{{label planReminder.pageTitle}}** in Instellingen een groep **{{label planExchange.group}}** met één schakelaar, **{{label planExchange.switch}}**. Hij staat uit tot je hem aanzet, en je eigen regels blijven in Veloq zolang hij uit staat.

{{walk settings-plan-exchange}}

Aanzetten opent een lijst voordat er iets wordt verstuurd, met de kop **{{label planExchange.listTitle}}**. Ze telt de regels die gaan, en **{{label planExchange.all}}** vinkt de komende aan of uit. Elke regel heeft zijn eigen vakje. Twee soorten staan ingeklapt onder een rij elk, en **{{label planExchange.show}}** opent ze en **{{label planExchange.fold}}** sluit ze weer:

- Regels uit het verleden, die niet zijn aangevinkt.
- Regels die zijn gewijzigd terwijl de schakelaar uit stond, die niet zijn aangevinkt.

Als je activiteiten van vóór vandaag hebt gekoppeld, zegt nog een rij hoeveel, en haar vakje beslist of die koppelingen ook gaan. **{{label planExchange.continue}}** zet hem aan met wat is aangevinkt, en **{{label planExchange.notNow}}** laat hem uit.

Wat wordt verstuurd, is de dag, sport, woorden, tijd, afstand, stappen en notitie van elke regel. Iedereen die die kalender op intervals.icu kan zien, ziet ze. Doelen, tijd weg en regels zonder dag worden nooit verstuurd. Een sessie die al op intervals.icu staat, wordt niet twee keer verstuurd.

Het heeft twee rechten op intervals.icu nodig, samen gevraagd op één pagina: kalender schrijven en activiteiten schrijven. Zonder kalender schrijven blijft de schakelaar uit, zegt de pagina het, en wordt er niets verstuurd. Zonder activiteiten schrijven gaan je regels nog wel, maar koppelingen blijven in Veloq, en **{{label planExchange.allow}}** vraagt het recht opnieuw. Een persoonlijke API-sleutel heeft beide al.

Onder de schakelaar zegt één regel hoe het ervoor staat: wanneer hij het laatst verstuurde, hoeveel regels wachten, of hoeveel er al op intervals.icu staan terwijl hij uit staat. Uitzetten stopt het versturen en laat alles wat al op intervals.icu staat zoals het is.

### Elke regel op het dagblad

Open een dag en elk van je eigen regels heeft een rij die zegt hoe het ervoor staat:

- **{{label planExchange.line.onIntervals}}**: verstuurd en aan beide kanten gelijk.
- **{{label planExchange.line.waiting}}**: nog niet verstuurd.
- **{{label planExchange.line.changedHere}}**: in Veloq gewijzigd sinds het versturen. **{{label planExchange.sendChange}}** verstuurt hem.
- **{{label planExchange.line.changedOnBothBare}}**: aan beide kanten gewijzigd, met de versie van de andere kant erbij. **{{label planExchange.useTheirs}}** neemt de versie van intervals.icu, en **{{label planExchange.keepMine}}** houdt de jouwe en verstuurt die.
- **{{label planExchange.line.removedThere}}**: van intervals.icu gehaald. De regel blijft in Veloq, en **{{label planExchange.sendAgain}}** zet hem daar terug.
- **{{label planExchange.line.refusedBare}}**: intervals.icu wees hem af, met de reden als die er was. **{{label planExchange.sendChange}}** probeert het opnieuw.
- **{{label planExchange.line.stays}}**: niet verstuurd, omdat hij niet was aangevinkt, met de reden als die er is: een regel uit het verleden, een regel zonder dag, een doel, tijd weg die nog loopt, of een die alleen in Veloq staat.

Er wordt niets op goed geluk verstuurd. Een regel gaat pas nadat je de schakelaar aanzette en hem aanvinkte, of hem daarna maakte.

## De week indelen

**{{label plan.arrange.menu}}**, in het menu bovenaan, maakt van elk van je eigen regels een rij die je kunt schuiven. Sleep zijn handvat naar een andere dag en houd het bij de boven- of onderkant van het scherm om daarheen te scrollen, of tik op de pijlen omhoog en omlaag om hem een dag tegelijk te verplaatsen. Bij heel grote tekst verdwijnt het handvat en blijven de pijlen. Regels uit de kalender van een bron verplaatsen hier niet.

**{{label plan.arrange.title}}** komt in de plaats van de balk. Er wordt niets geschreven tot **{{label common.done}}**, dat de hele week als één wijziging met één Ongedaan maken verstuurt. **{{label common.cancel}}** en Terug verlaten de modus, en vragen eerst als je iets hebt verplaatst. Als een regel veranderde of verdween terwijl je indeelde, verschuift er niets en noemt de melding hem.

## Eerdere weken toewijzen

**{{label weekPlan.assignTitle}}** in het menu bovenaan het scherm opent elke eerdere sessie en wedstrijd waarop geen activiteit antwoordt, vier weken tegelijk. **{{label weekPlan.assignLoadMore}}** gaat verder terug.

Als er die dag precies één activiteit van dezelfde sport is gedaan en er geen andere open regel van die sport op staat, noemt de rij haar. Elk vakje begint leeg, en er wordt niets toegewezen tot je het aanvinkt en op **{{label weekPlan.assignButton}}** drukt. **{{label weekPlan.assignSelectAll}}** vinkt de suggesties aan en laat de rest. Een rij met meerdere activiteiten om uit te kiezen zegt **{{label weekPlan.assignChoose}}** en opent de lijst. Een regel zonder iets in de buurt blijft buiten beschouwing.

De hele partij is één wijziging met één Ongedaan maken. Als een regel of activiteit al een antwoord kreeg terwijl de pagina open stond, wordt er niets toegewezen en zegt de pagina welke.

## De balk

Onderaan het scherm, die blijft staan als de week verandert:

- **{{label weekPlan.previousWeek}}** en **{{label weekPlan.nextWeek}}** gaan een week tegelijk verder.
- **{{label weekPlan.thisWeek}}** springt terug naar de huidige week. Hij is gedimd als je er al bent.
- **{{label weekPlan.add}}** begint een nieuwe regel.

Na een wijziging biedt het menu bovenaan een Ongedaan maken ervoor, dat haar terugzet.

## Opgeslagen trainingen en plannen

**{{label planLibrary.title}}**, in het menu bovenaan, bewaart wat je opnieuw wilt gebruiken. Het heeft twee lijsten.

**{{label planLibrary.workouts}}** bevat elke opgeslagen training, duur en kracht samen, de laatst gebruikte bovenaan. Tik op een training om zijn bouwer te openen. Houd hem ingedrukt om hem te hernoemen, te dupliceren of te verwijderen. Een opgeslagen training wijzigen herschrijft nooit een week: elke regel heeft zijn eigen kopie. Als komende regels nog de oude hebben, biedt Veloq aan ze bij te werken, en laat het regels uit het verleden en beantwoorde regels met rust.

**{{label planLibrary.addFromFile}}**, onder de trainingen, leest één FIT-, ZWO-, MRC- of ERG-trainingsbestand en toont het voordat er iets wordt geschreven: de stappenbalk, het aantal stappen, de sport en alles wat het bestand zei dat een training van stappen niet kan houden, zoals berichten op het scherm. Een bestand dat geen sport noemt, vraagt je om hardlopen, fietsen of zwemmen te kiezen. Doelen in een ZWO- of MRC-bestand blijven een percentage van je FTP, en in een ERG-bestand of een FIT-bestand in watt blijven ze watt. **{{label planLibrary.addToDay}}** zet hem op de dag die je kiest, en **{{label weekPlan.saveForReuse}}** bewaart hem zonder dag in je opgeslagen trainingen. Elk is één wijziging met zijn eigen Ongedaan maken. Een opgenomen activiteit wordt doorverwezen naar **{{label planLibrary.fileOpenImport}}**, en een krachtbestand naar de krachtimport. Een bestand van meer dan 512 KB of met meer stappen dan een training houdt, wordt met de reden geweigerd.

**{{label planLibrary.plans}}** bevat je opgeslagen plannen. Om er een te maken tik je in de weken op **{{label plan.weeks.select}}**, vink je de weken aan en tik je op **{{label planLibrary.saveAsPlan}}**. Een plan neemt wat het kopiëren van een week neemt: sessies en notities op een dag. Wedstrijden, tijd weg, doelen, de notitie van de week, gekoppelde activiteiten, koppelingen en herhalingen blijven weg. Elke training gaat helemaal mee, dus een plan blijft zoals je het opsloeg, wat er later ook met de training gebeurt.

Een opgeslagen plan opent als zijn weken, „Week 2 van 8”, zonder data. Bewerk een regel met hetzelfde blad als elke andere regel. Dat wijzigt alleen het plan, nooit je kalender.

**{{label planLibrary.beginPlan}}** vraagt maar één ding: beginnen op een maandag, of eindigen op een wedstrijd die al in je plan staat, zodat een opbouw van acht weken voor een halve marathon eindigt in de wedstrijdweek. Het toont elke week die het vult, wat het toevoegt en wat er al is. Het voegt alleen toe. Een regel die gelijk is aan een die al in de week staat, blijft weg, en als een week te vol zou worden, wordt er niets geschreven en wordt de week genoemd. Het hele plan gaat er met één Ongedaan maken weer af.

Een opgeslagen plan verwijderen laat de regels die er al uit zijn toegevoegd staan. Veloq levert geen eigen plannen mee.
