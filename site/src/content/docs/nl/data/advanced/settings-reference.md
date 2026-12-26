---
title: Het instellingenscherm, rij voor rij
description: Waar elke instelling op de tab Instellingen staat, welke rijen er soms zijn en wat de keuzes bij Weergave, Kaarten en Opslag zijn.
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

Dit is de tab Instellingen zoals hij is gebouwd, groep voor groep. Een rij met "soms" blijft verborgen tot is wat hij nodig heeft.

## De tab, van boven naar beneden

Bovenaan staat de rij **{{label settings.account}}**, die je account opent. Een offlinerij verschijnt erboven als de telefoon geen netwerk heeft, en een kaart over opnametoestemming verschijnt als opnemen er een nodig heeft. Het pictogram voor gekoppelde apparaten staat rechtsboven op de tab.

| Groep | Rijen |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}} en **{{label layout.editScreens}}**, één rij die elk scherm opsomt dat je kunt indelen |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (soms), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}} en, als ze worden aangeboden, {{label support.tipTitle}} en een link om je op intervals.icu te abonneren |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}} en, met debugmodus ontgrendeld, de schakelaar {{label settings.debugMode}} en het ontwikkelaarsdashboard zodra die aanstaat |

Onder de groepen staat de versieregel. {{fact debug.unlockTaps}} tikken erop, elk binnen {{fact debug.unlockSeconds}} seconden na de vorige, ontgrendelen de schakelaar **{{label settings.debugMode}}**. Zet je debugmodus aan, dan komen het ontwikkelaarsdashboard en diagnostiek op activiteits-, sectie- en routepagina's.

De rij **Backup & restore** toont een opmerking in plaats van een datum zolang back-ups wachten op de herstelsleutel, en toont de datum van de laatste back-up alleen als automatische back-up aanstaat.

## {{label settings.display}}

**{{label settings.appearance}}** is System, Light of Dark. **{{label settings.units}}** is Auto, Metric of Imperial, waarbij Auto je intervals.icu-voorkeur gebruikt als die gekoppeld is, en anders de regionale instellingen van de telefoon. **{{label settings.formDisplay}}** is Auto, Absolute of Percent. **{{label settings.primarySport}}** is Cycling, Running of Swimming. **{{label settings.language}}** toont de talen waarin de app vertaald is, dat zijn {{fact app.locales.length}} locales, regionale varianten meegeteld.

## {{label settings.maps}}

**{{label settings.terrain3D}}** is Off, Smart of Always. Smart tekent feedkaarten en activiteitskaarten in 3D als het laagste en hoogste punt van een route {{fact maps.smartReliefMetres}} m of meer uit elkaar liggen. **{{label settings.defaultStyle}}** kiest de basiskaart, en **{{label settings.smartFallback}}** zegt waarop een slimme satellietstijl terugvalt waar de beelden slecht zijn. **{{label settings.customiseByActivity}}** stelt een kaartstijl in per type activiteit. De heatmap en de lijst met activiteiten die erin verborgen zijn staan hier ook, en de heatmap uitzetten verwijdert zijn tegels.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** is een van {{fact maps.tileBudgetChoicesMb}} MB en begint op {{fact maps.tileBudgetDefaultMb}}. Een megabyte is hier een miljoen bytes. **{{label settings.clearMapCaches}}**, zichtbaar zodra er een kaartcache is om te wissen, verwijdert kaarttegels, heatmaptegels en 3D-voorvertoningen, en ze komen terug terwijl je de kaarten gebruikt. **{{label settings.clearAllReload}}** wist gecachete activiteiten, tracks en routeherkenning en downloadt ze opnieuw, en is niet beschikbaar in de demo. Activiteiten en streams worden nooit op leeftijd verwijderd.

## {{label planReminder.pageTitle}}

De pagina bevat de planherinnering, **{{label planReminder.switch}}**, uit tot je hem aanzet. Ze noemt elke ochtend de sessies en wedstrijden van de dag, zwijgt op een lege dag, en de telefoon houdt er 14 dagen van vast, dus ze stoppen als je Veloq 14 dagen niet opent. Met een intervals.icu-account heeft ze ook een groep **{{label planExchange.group}}** met **{{label planExchange.switch}}**, uit tot je hem aanzet, en daaronder één regel die zegt wanneer er voor het laatst is verstuurd en hoeveel items wachten. Een horlogeregel zegt naar welke horloges intervals.icu trainingen stuurt. Wat de schakelaar verstuurt, welke twee toestemmingen hij vraagt en wat uitzetten doet staat bij [plannen uitwisselen](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Alleen zichtbaar zolang een intervals.icu-bron gekoppeld is. Het venster begint op {{fact sync.activityDays}} dagen. De schuif gaat alleen verder terug, en toont ongeveer hoeveel activiteiten dat zijn en een ondergrens voor hoe lang ze duren, want intervals.icu beperkt hoe snel ze opgevraagd kunnen worden.
