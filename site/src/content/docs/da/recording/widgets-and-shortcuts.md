---
title: Widgets og genveje
description: Widgets på startskærmen, hvor friske de er, og de måder, du kan åbne Veloq klar til optagelse uden for appen.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq har fem widgets til startskærmen og et par måder at åbne appen klar til optagelse. Det hele ligger på telefonen, og intet bliver sendt til en server.

## Widgetsene

- **Oversigt**: et hovedtal, hvordan det har ændret sig over plottets dage, og et plot af hovedtallet alene med de to grænser skrevet ud. Større størrelser tilføjer form, dine støttetal og en optageknap. Se nedenfor.
- **Seneste aktivitet**: den sidste aktivitet, hvordan den klarede sig på sin rute, og eventuelle rekorder.
- **Indsigt**: dine øverste indsigter, og du vælger, hvilke slags.
- **Styrke**: et kropsdiagram over de seneste tredive dage.
- **Plan**: hvad der er planlagt i dag, og på en mellemstor widget de næste to dage også. Se nedenfor.

På Android kan hver widget ændre størrelse, og Oversigt og Indsigt har en opsætningsskærm, hvor du vælger op til fire støttetal. Opsætningsskærmen for Oversigt har også valget om trætheds-linjen. På en iPhone ligger widgets kun på startskærmen, ikke på låseskærmen. At vælge tal eller slags indsigt kræver iOS 17, og en ældre iPhone viser et fast sæt.

### Hvad Oversigt viser

Alle størrelser læses i samme rækkefølge: navnet, ét stort tal, dets ændring i ord og så plottet.

- **Lille**: hovedtallet og dets ændring, for eksempel "+6" over "30 dage", og så et plot af hovedtallet. Hvor feltet er bredt nok, står form og dens zone ved siden af hovedtallet.
- **Mellem**: hovedtallet, dets ændring og dets plot til venstre. Til højre er trætheds-tallet, form med sin zone og dine støttetal. Lave felter og stor tekst dropper de sidste tal først.
- **Stor**: det samme, med seks ugers form over sine zoner. Fra 300 dp i højden får træthed også et plot under hovedtallet.

Ændringen dækker de dage, plottet viser, og billedteksten siger, hvor mange. Med mindre historik står det faktiske antal dage.

Plottet tegner hovedtallet alene. Trætheds-linjen er slået fra som standard, så den deler ikke længere plottet. For at slå den til skal du bruge **Vis trætheds-linje** i indstillingerne for oversigtskortet i appen, eller valget på widgetens egen opsætningsskærm på Android og i dens redigeringsskærm på iPhone. Træthed får så sit eget plot med navn, tal og grænser. På en lille eller mellem widget tager det plads fra de sidste støttetal. Når feltet er for lille til begge, forbliver træthed et tal.

Uden en fitnesskilde fører widgetten med ugens tid, så ugens aktiviteter og vægt, og tegner intet plot. Hovedtalsvalget på widgettens egen opsætningsskærm viser ugen ved siden af fitness, form og HRV, og en widget sat til et af dem beholder det.

Plottets skala starter ikke ved nul. Den løber fra den laveste til den højeste værdi i de viste dage, rundet ud, og er aldrig smallere end 10 point. Begge grænser er skrevet ud, og der er ingen fyld under linjen. En stabil måned kan derfor se stejl ud, så læs grænserne og ændringen i ord. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Widgets opdateres efter hver synkronisering. Android opdaterer dem også hver sjette time, når der er net og batteri nok, og hvor du har slået den baggrundstjek af Garmin til, kører den først i samme omgang. En iPhone genindlæser cirka hver fjerde time, men det er iOS, der bestemmer hvornår. Efter et døgn uden opdatering bliver aldersangivelsen gul på begge. Når du er logget ud eller i demoen, viser en widget eksempeltal markeret som demo.

### Hvad Plan viser

Plan er din uge på startskærmen, uden at du skal scrolle. Lille viser dagens første post med et antal for alt andet, der er planlagt den dag. Mellem viser i dag, i morgen og i overmorgen, én række hver. En dag uden noget siger det, og rækkerne beholder deres pladser begge veje.

Widgetten gemmer den kommende uge på telefonen og vælger i dag efter telefonens egen dato, så den går videre ved midnat uden at åbne Veloq. Tryk på en række, og Plan åbner på den dag.

Løb, pas og din egen fridag vises. Noter bliver væk, og det gør en sygdoms- eller skadesmarkering, en forbundet kilde har sendt, da enhver kan kigge på en startskærm. Er der intet planlagt i den kommende uge, eller har Veloq ikke skrevet planen endnu, beder widgetten dig åbne Veloq. Log ud eller slet biblioteket, og den ryddes.

## At starte en optagelse udefra

Hver af disse åbner Veloq på optageskærmen med sporten valgt. Du trykker stadig selv på start. Det er med vilje, så et tryk i lommen ikke optager noget.

| | Android | iPhone |
|---|---|---|
| Hold på appikonet | Tre seneste sportsgrene | Tre seneste sportsgrene |
| Hurtigindstillingsflise | Ja | Nej |
| Kontrolcenter, låseskærm, handlingsknap | Nej | iOS 18 og nyere |
| Siri, Spotlight, Genveje | Nej | "Start en aktivitet på Veloq" eller en seneste sport |
| Widgetknap | Oversigt, mellem og op | Oversigt, mellem og stor |

## Uden for appen, mens du optager

En Android-optagelse har en notifikation med uret, distance, gennemsnitsfart og et rutespor, og knapper til pause, omgang og afslut. En iPhone har en Live Activity og Dynamic Island med uret, distance, fart og spor og en pauseknap på iOS 17 og nyere. En iPad har ingen Live Activities. [Notifikationer](../notifications/) viser, hvad Veloq ellers sender.
