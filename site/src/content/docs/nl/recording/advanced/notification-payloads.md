---
title: Meldingen en wat ze versturen
description: Welke meldingen Veloq kan plaatsen, welke bibliotheken ze kunnen krijgen, hoe de zin van een melding wordt gekozen en wat de telefoon verlaat om er een te maken.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Een Veloq-melding wordt op de telefoon gebouwd, uit je eigen bibliotheek, en de server die haar aflevert ziet nooit wat erin staat. Deze pagina somt de soorten op, wie ze kan krijgen, hoe een zin wordt gekozen en wat er onderweg is.

## De soorten

| Soort                            | Wanneer                           | Vereist de Veloq-schakelaar | Server betrokken                               |
| -------------------------------- | --------------------------------- | --------------------------- | ---------------------------------------------- |
| Nieuwe activiteit                | Er komt een activiteit binnen     | Ja                          | Met intervals.icu OAuth ja. Met Garmin nee     |
| Opname bezig                     | Je neemt op                       | Alleen de telefoontoestemming | Nee                                          |
| Opname onderbroken               | Android sloot de app midden in de rit | Alleen de telefoontoestemming | Nee                                      |
| Rust voorbij                     | Een rust eindigt in een krachttraining | Alleen de telefoontoestemming | Nee                                     |
| Een gekoppelde browser wil verbinden | Een gekoppelde browser wekt de telefoon | Een eigen verloop    | Ja, met een ondoorzichtige id                  |

## Welke bibliotheken activiteitsmeldingen kunnen krijgen

- **intervals.icu via OAuth.** De server meldt het de telefoon, dus de telefoon kan het horen terwijl Veloq dicht is.
- **Garmin-koppeling.** Alleen lokaal: er verlaat geen token de telefoon. De telefoon kondigt een activiteit aan als hij de activiteit zelf ophaalt, wat hij doet zolang de app open is. Hij pollt niet als de app dicht is. Een activiteit telt alleen als ze in de laatste {{fact recording.pulledRideHours}} uur begon, want de eerste ophaalronde reikt maanden terug en die activiteiten zijn geschiedenis, geen nieuws.
- **intervals.icu via persoonlijke API-sleutel.** Geen. De app zegt: "{{label notifications.settings.requiresOAuth}}"
- **Alleen bestanden.** Geen. "{{label notifications.settings.requiresRideSource}}"
- **Apple Gezondheid, Health Connect.** Op zichzelf geen. Naast een bron die kan melden wordt ook een gezondheidstraining van de laatste {{fact recording.pulledRideHours}} uur aangekondigd, als een start of een terugkeer naar de app haar leest.
- **Demo.** Geen.

## Ze aanzetten

Open **{{label navigation.settings}}**, dan **{{label notifications.settings.title}}** en kies **{{label notifications.settings.enable}}**. Bij een bron die pusht komt eerst de privacyverklaring, die je accepteert met **{{label notifications.privacy.accept}}**, en dan vraagt de telefoon om zijn eigen toestemming. Vijf verdere schakelaars, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** en **{{label notifications.settings.strengthSession}}**, staan standaard aan.

## Hoe de zin wordt gekozen

Veloq loopt voor de activiteit deze lijst af en gebruikt de eerste regel die geldt. Een woord tussen dubbele accolades staat voor een naam of tijd die Veloq invult.

1. Een record op een route met naam: "{{label notifications.activityBody.routePr}}", met hoeveel sneller als dat bekend is.
2. Een record op één sectie: "{{label notifications.activityBody.sectionPr}}".
3. Records op meerdere secties: "{{label notifications.activityBody.sectionPrMany}}".
4. Een record op een route zonder naam: "{{label notifications.activityBody.routePrUnnamed}}".
5. Een fitnessmijlpaal.
6. Sneller dan gebruikelijk op een route met naam: "{{label notifications.activityBody.fasterOnRoute}}".
7. Sneller dan gebruikelijk op sommige van haar secties: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Langzamer dan gebruikelijk op een route met naam, dan op een sectie met naam: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. Een sectie die de activiteit vond: "{{label notifications.activityBody.newSection}}".
10. Anders de gewone "{{label notifications.activityRecorded.title}}" boven de naam van de activiteit.

Regels 1 tot 4 vereisen dat **{{label notifications.settings.sectionPr}}** aan staat, regel 6 en het snellere aantal in regel 7 vereisen **{{label notifications.settings.fasterThanUsual}}** aan, regel 8 en het langzamere aantal in regel 7 vereisen **{{label notifications.settings.slowerThanUsual}}** aan, en regel 9 vereist **{{label notifications.settings.newSection}}** aan. Een regel waarvan de schakelaar uit staat wordt overgeslagen voor de volgende. De spierregel van een krachttraining vereist **{{label notifications.settings.strengthSession}}** aan. Gebruikelijk op een route of sectie is de mediaan van de drie inspanningen vlak vóór de activiteit in haar richting, waarbij er geen meer dan {{fact routes.trendReachDays}} dagen ouder is dan de activiteit, en de eigen tijd van de activiteit wordt ermee vergeleken. Met minder dan drie van zulke inspanningen is er geen gebruikelijke tijd en dus geen regel erover: een verschil binnen {{fact recording.notificationUsualDeadbandPercent}} % van gebruikelijk, of onder een seconde, claimt niets. Regel 7 vereist minstens één snellere sectie uit twee of meer, zodat "0 van 7" nooit wordt geschreven. Als er ruimte is, volgt hetzelfde aantal op elke andere regel, zoals in "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". Een sectie telt als gevonden door de activiteit als de engine haar sneed binnen {{fact recording.newSectionMinutes}} minuten nadat de activiteit binnenkwam, en elke andere activiteit erover minstens zo lang eerder was binnengekomen. De titels zijn **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** en **{{label notifications.activityRecorded.title}}**. De tekst wordt afgekapt op {{fact recording.notificationBodyMax}} tekens, want zoveel toont een Android-vergrendelscherm ongeveer voor het de regel inklapt, en een route- of sectienaam erin op {{fact recording.notificationPlaceMax}}, of minder als de tekst anders te lang wordt. Met routeherkenning uit zijn er geen route- of sectieregels.

Een krachttraining zegt **{{label notifications.activityBody.strengthMuscles}}**, wat de twee schakelaars ook zeggen.

### Mijlpalen

- **FTP** telt als die met minstens {{fact recording.notificationFtpWatts}} W is gestegen (de standaard, die je kunt veranderen) over de laatste dertig dagen. Het wordt één keer gezegd, bij de eerste activiteit van de dag waarop de stijging voor het eerst geldt, dus de tweede activiteit van een dag herhaalt het niet.
- **Hardloop- en zwemtempo** tellen op de dag waarvan de meting de trend verbeterde, voorbij de dode band van de trendtabel. Ook hier kan alleen de eerste hardloop- of zwemactiviteit van de dag het dragen.

### Eén melding per activiteit

Elke activiteit meldt één keer. Als Veloq op Android iets nieuws vindt, zoals een record dat gevonden is nadat de gewone melding was geplaatst, past het de melding aan zolang ze nog in je lade staat, zonder geluid. Een identieke melding wordt nooit twee keer geplaatst, dus een weggeveegde melding komt niet terug. Op iPhone is nog niet gecontroleerd wat een weggeveegde melding doet als er iets nieuws opduikt, dus deze pagina belooft daar niets over.

## Wat de telefoon verlaat

{{diagram alert-is-posted}}

Voor een bibliotheek die wordt gepusht geeft de telefoon de server een **pushtoken, zijn platform, de atleet-id en een pushsleutel**, een willekeurige sleutel die de telefoon één keer maakt en bewaart in zijn eigen beveiligde opslag. De server bewaart ze {{fact recording.deviceTokenDays}} dagen, verlengt ze één keer als de helft van die tijd voorbij is wanneer de app opent, en houdt hooguit {{fact recording.devicesPerAthlete}} apparaten per atleet bij.

Als intervals.icu de server over een activiteit vertelt, stuurt de server de telefoon de gebeurtenisnaam, de atleet-id en de activiteit-id, verzegeld onder de pushsleutel van de telefoon met de tijd van verzenden, en op een iPhone met de titel en tekst van de gewone regel. Het bericht gaat via Expo, dan Apple of Google, en zij zien dat er een bericht is verstuurd, de tijd en de grootte, maar niet voor wie het is of welke activiteit. De server heeft de sleutel, dus de id's zijn verborgen voor de bedrijven die het bericht bezorgen en niet voor de server. Een telefoon met een versie die geen sleutel stuurde krijgt de velden onverzegeld. De server onthoudt een gebeurtenis die hij heeft afgehandeld een paar minuten, zodat een herhaling niet twee keer wordt gepusht. **De zin staat nooit op de server.**

De telefoon opent de verzegelde velden zelf. Een bericht dat niet opent onder zijn sleutel wordt niet uitgevoerd: Android plaatst er niets voor, en een iPhone toont de gewone regel van de server zonder iets op te halen en zonder activiteit om te openen. Zodra de telefoon een verzegelde push heeft geopend, wordt een push die met onverzegelde id's aankomt op dezelfde manier behandeld, omdat iedereen met het pushtoken en de atleet-id er een zou kunnen sturen. Dat geldt tot de telefoon zich de volgende keer bij de server registreert, zodat een server die de sleutel kwijt is de telefoon niet stil laat.

- **iPhone.** De server stuurt een gewone "Activity Recorded", en een meldingsextensie op de telefoon opent de verzegelde velden en herschrijft het naar de zin, wat zelfs kan nadat je de app geforceerd afsluit. Mislukt het herschrijven, dan blijft de gewone regel staan. Een telefoon die opnieuw is gestart en nog niet ontgrendeld kan zijn pushsleutel niet lezen, dus hij toont de gewone regel. Op een telefoon die is uitgelogd bij Veloq wordt de gewone regel geplaatst zonder de activiteit die ze noemt, zodat een tik de app opent en niet een activiteit die de bibliotheek niet heeft.
- **Android.** Een stille push wekt een worker, die de tekst bouwt. Een registratie van een oudere versie, zonder inloggegeven, krijgt in plaats daarvan een zichtbare push. Na een geforceerde stop levert Android niets af tot de app weer is geopend.
- **Fitness-, welzijns-, prestatie- en instellingengebeurtenissen** synchroniseren stil en tonen niets.
- **Meldingen uitzetten** verwijdert het token. Is de server onbereikbaar, dan zegt de app dat, en het record verloopt na {{fact recording.deviceTokenDays}} dagen sowieso.

De telefoon vraagt Expo ook om een pushtoken. Veloq heeft de iPhone-kant nog niet van begin tot eind gecontroleerd, en een iPhone kan twee meldingen tonen voor één upload.
