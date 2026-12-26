---
title: Notifikationer og hvad de sender
description: Hvilke notifikationer Veloq kan sende, hvilke biblioteker der kan få dem, hvordan en notifikations sætning vælges, og hvad der forlader telefonen for at lave en.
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

En Veloq-notifikation bygges på telefonen ud fra dit eget bibliotek, og den server, der leverer den, ser aldrig, hvad der står i den. Denne side lister slagene, hvem der kan få dem, hvordan en sætning vælges, og hvad der rejser.

## Slagene

| Slags                            | Hvornår                              | Kræver Veloq-kontakten      | Server involveret                              |
| -------------------------------- | ------------------------------------ | --------------------------- | ---------------------------------------------- |
| Ny aktivitet                     | En aktivitet ankommer                | Ja                          | Med intervals.icu OAuth ja. Med Garmin nej     |
| Optagelse i gang                 | Du optager                           | Kun telefonens tilladelse   | Nej                                            |
| Optagelse afbrudt                | Android lukkede appen midt på turen  | Kun telefonens tilladelse   | Nej                                            |
| Hvil forbi                       | En pause slutter i et styrkepas      | Kun telefonens tilladelse   | Nej                                            |
| En koblet browser vil forbinde   | En koblet browser vækker telefonen   | Sit eget forløb             | Ja, med et uigennemsigtigt id                  |

## Hvilke biblioteker der kan få aktivitetsnotifikationer

- **intervals.icu med OAuth.** Serveren fortæller telefonen det, så telefonen kan få besked, mens Veloq er lukket.
- **Garmin-forbindelse.** Kun lokalt: ingen token forlader telefonen. Telefonen melder en aktivitet, når den selv henter aktiviteten, hvilket den gør, mens appen er åben. Den poller ikke, mens den er lukket. En aktivitet tæller kun, hvis den startede inden for de seneste {{fact recording.pulledRideHours}} timer, da den første hentning rækker måneder tilbage, og de aktiviteter er historie, ikke nyheder.
- **intervals.icu med personlig API-nøgle.** Ingen. Appen siger: "{{label notifications.settings.requiresOAuth}}"
- **Kun filer.** Ingen. "{{label notifications.settings.requiresRideSource}}"
- **Apple Health, Health Connect.** Ingen alene. Ved siden af en kilde, der kan notificere, meldes en sundhedstræning fra de seneste {{fact recording.pulledRideHours}} timer også, når en opstart eller en tilbagevenden til appen læser den.
- **Demo.** Ingen.

## At slå dem til

Åbn **{{label navigation.settings}}**, så **{{label notifications.settings.title}}**, og vælg **{{label notifications.settings.enable}}**. Med en kilde, der pusher, kommer privatlivsbeskeden først, og du accepterer den med **{{label notifications.privacy.accept}}**, så spørger telefonen om sin egen tilladelse. Fem yderligere kontakter, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** og **{{label notifications.settings.strengthSession}}**, er slået til som standard.

## Hvordan sætningen vælges

Veloq går ned ad denne liste for aktiviteten og bruger den første linje, der holder. Et ord i dobbelte klammer står for et navn eller et tidspunkt, som Veloq udfylder.

1. En rekord på en navngivet rute: "{{label notifications.activityBody.routePr}}", med hvor meget hurtigere, når det er kendt.
2. En rekord på én strækning: "{{label notifications.activityBody.sectionPr}}".
3. Rekorder på flere strækninger: "{{label notifications.activityBody.sectionPrMany}}".
4. En rekord på en rute uden navn: "{{label notifications.activityBody.routePrUnnamed}}".
5. En konditionsmilepæl.
6. Hurtigere end sædvanligt på en navngivet rute: "{{label notifications.activityBody.fasterOnRoute}}".
7. Hurtigere end sædvanligt på nogle af dens strækninger: "{{label notifications.activityBody.sectionSummarySlower}}".
8. Langsommere end sædvanligt på en navngivet rute, så på en navngivet strækning: "{{label notifications.activityBody.slowerOnRoute}}", "{{label notifications.activityBody.slowerOnSection}}".
9. En strækning, aktiviteten fandt: "{{label notifications.activityBody.newSection}}".
10. Ellers den almindelige "{{label notifications.activityRecorded.title}}" over aktivitetens navn.

Linje 1 til 4 kræver, at **{{label notifications.settings.sectionPr}}** er slået til, linje 6 og tallet for hurtigere i linje 7 kræver, at **{{label notifications.settings.fasterThanUsual}}** er slået til, linje 8 og tallet for langsommere i linje 7 kræver, at **{{label notifications.settings.slowerThanUsual}}** er slået til, og linje 9 kræver, at **{{label notifications.settings.newSection}}** er slået til, og en linje, hvis kontakt er slået fra, springes over til den næste. Muskellinjen i et styrkepas kræver, at **{{label notifications.settings.strengthSession}}** er slået til. Sædvanligt på en rute eller en strækning er medianen af de tre indsatser lige før aktiviteten i dens retning, hvor ingen tæller, hvis den er mere end {{fact routes.trendReachDays}} dage ældre end aktiviteten, og aktivitetens egen tid sammenlignes med den. Med færre end tre sådanne indsatser er der intet sædvanligt og ingen linje om det: en ændring inden for {{fact recording.notificationUsualDeadbandPercent}} % af det sædvanlige, eller under et sekund, påstår intet. Linje 7 kræver mindst én hurtigere strækning ud af to eller flere, så "0 af 7" skrives aldrig. Når der er plads, følger det samme tal efter enhver anden linje, som i "{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}". En strækning tæller som fundet af aktiviteten, når motoren skar den inden for {{fact recording.newSectionMinutes}} minutter efter, at aktiviteten ankom, og hver anden aktivitet over den var ankommet mindst så længe før. Titlerne er **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** og **{{label notifications.activityRecorded.title}}**. Brødteksten skæres til {{fact recording.notificationBodyMax}} tegn, da det er cirka, hvad en Android-låseskærm viser, før den folder linjen sammen, og et rute- eller strækningsnavn i den til {{fact recording.notificationPlaceMax}}, eller færre, når brødteksten ellers ville løbe over. Med rutematchning slået fra er der ingen rute- eller strækningslinjer.

Et styrkepas siger **{{label notifications.activityBody.strengthMuscles}}**, uanset hvad de to kontakter siger.

### Milepæle

- **FTP** tæller, når den er steget med mindst {{fact recording.notificationFtpWatts}} W (standarden, som kan ændres) over de seneste tredive dage. Den siges én gang, på dagens første aktivitet, den dag stigningen først holder, så dagens anden aktivitet ikke gentager den.
- **Tempo for løb og svømning** tæller den dag, hvis aflæsning forbedrede tendensen, ud over dødbåndet i tendenstabellen. Igen kan kun dagens første løb eller svømning bære den.

### Én besked for hver aktivitet

Hver aktivitet giver besked én gang. På Android ændrer Veloq posten, mens den stadig er i din bakke, uden lyd, hvis den finder noget nyt, som en rekord fundet, efter den almindelige post blev sendt. En identisk post sendes aldrig to gange, så en afvist post kommer ikke tilbage. På iPhone er det endnu ikke kontrolleret, hvad en afvist post gør, når der dukker noget nyt op, så denne side lover intet om det.

## Hvad der forlader telefonen

{{diagram alert-is-posted}}

For et bibliotek, der pushes til, giver telefonen serveren et **push-token, sin platform, atlet-id'et og en push-nøgle**, en tilfældig nøgle, telefonen laver én gang og gemmer i sit eget sikre lager. Serveren gemmer dem i {{fact recording.deviceTokenDays}} dage, fornyer dem, når halvdelen af den tid er gået, mens appen åbner, og rummer højst {{fact recording.devicesPerAthlete}} enheder for en atlet.

Når intervals.icu fortæller serveren om en aktivitet, sender serveren telefonen begivenhedens navn, atlet-id'et og aktivitets-id'et, forseglet under telefonens push-nøgle med det tidspunkt, det blev sendt, og på en iPhone titlen og brødteksten af den almindelige linje. Beskeden går gennem Expo, så Apple eller Google, og de ser, at en besked blev sendt, dens tidspunkt og dens størrelse, men ikke hvem den er til, eller hvilken aktivitet. Serveren har nøglen, så id'erne er skjult for de firmaer, der leverer beskeden, og ikke for serveren. En telefon med en version, der ikke sendte nogen nøgle, får felterne uforseglet. Serveren husker en begivenhed, den har håndteret, i nogle få minutter, så en gentagelse ikke pushes to gange. **Sætningen ligger aldrig på serveren.**

Telefonen åbner selv de forseglede felter. En besked, der ikke åbner under sin nøgle, handles der ikke på: Android sender intet for den, og en iPhone viser serverens almindelige linje uden noget hentet og uden en aktivitet at åbne. Når telefonen har åbnet en forseglet push, behandles en push, der kommer med uforseglede id'er, på samme måde, da enhver med push-tokenet og atlet-id'et kunne sende en. Det gælder, indtil telefonen næste gang registrerer sig hos serveren, så en server, der har mistet nøglen, ikke efterlader telefonen tavs.

- **iPhone.** Serveren sender en almindelig "Activity Recorded", og en notifikationsudvidelse på telefonen åbner de forseglede felter og omskriver den til sætningen, hvilket også kan lade sig gøre, efter du har tvunget appen til at lukke. Mislykkes omskrivningen, står den almindelige linje. En telefon, der er genstartet og endnu ikke låst op, kan ikke læse sin push-nøgle, så den viser den almindelige linje. På en telefon, der er logget ud af Veloq, sendes den almindelige linje uden den aktivitet, den nævner, så et tryk åbner appen og ikke en aktivitet, biblioteket ikke har.
- **Android.** En lydløs push vækker en arbejder, som bygger teksten. En registrering lavet af en ældre version, uden legitimationsoplysning, får i stedet en synlig push. Efter en tvungen stop leverer Android intet, før appen åbnes igen.
- **Begivenheder for kondition, wellness, bedrifter og indstillinger** synkroniserer stille og viser intet.
- **At slå notifikationer fra** fjerner tokenet. Kan serveren ikke nås, siger appen det, og posten udløber alligevel efter {{fact recording.deviceTokenDays}} dage.

Telefonen beder også Expo om et push-token. Veloq har endnu ikke kontrolleret iPhone-siden fra ende til anden, og en iPhone kan vise to poster for én upload.
