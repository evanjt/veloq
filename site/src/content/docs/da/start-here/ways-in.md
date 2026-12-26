---
title: Måder at komme ind på
description: Alle måder at få dine aktiviteter ind i Veloq på, og hvad hver især giver dig.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

Den første skærm fører med **{{label login.tryDemo}}**, et eksempelbibliotek, der ikke beholder noget, og tilbyder så flere døre. De ender alle det samme sted, i et bibliotek på din telefon, og de adskiller sig i, hvad der holder det opdateret. Du kan tilføje flere kilder senere, så det første valg er ikke for livet.

## Startmulighederne

**{{label login.startRecord}}** åbner et tomt bibliotek på optagelsesskærmen. Den kræver ingen konto og beholder hver optagelse på telefonen.

**{{label login.loginWithIntervals}}** er den, der har mest i sig. Nye aktiviteter kommer af sig selv, sammen med dine wellnesstal, den planlagte kalender og intervals.icu's egne tal. Veloq beder om læseadgang til dine aktiviteter, din wellness, kalender og dine indstillinger, og beder kun igen om skriveadgang, når den første optagelse vil uploade. Kodeudvekslingen går gennem `auth.veloq.fit`, et lille relæ, der holder appens hemmelighed og ingen af dine data. Det kræver netværk. Har du ingen konto endnu? **{{label login.createAccount}}** åbner intervals.icu's tilmeldingsside.

**{{label login.startWithoutAccount}}** er den, hvor du ikke skal tilmelde dig noget. Den åbner et tomt bibliotek og fører dig til filimporten, så du kan hente det ind, du allerede har. Alt på din telefon virker derfra: strækninger, ruter, fitness, backup og optagelse. Det, du går glip af, er, at nye aktiviteter kommer automatisk, for der er intet, der fylder biblioteket.

**{{label login.startGarmin}}** åbner et ark, der fører dig til Garmins nøgleside og derefter tager imod den nøgle, du indsætter. Den kræver ingen intervals.icu-konto: Garmin sender dine aktiviteter og din wellness, og Veloq tjekker for nye, når appen åbner.

Under hver knap viser skærmen, hvad den start giver, og hvornår den advarer, så du kan vælge med fordele og ulemper foran dig. Veloq har ingen konto af sig selv: du kan tilføje eller fjerne enhver kilde senere, og dit bibliotek bliver.

Starten med sundhedslageret vises på en telefon, der har et. Den åbner biblioteket og beder derefter om adgang til det lager.

## Garmin og intervals.icu sammen

**{{label login.startBoth}}** logger ind med intervals.icu og åbner derefter arket til Garmin-nøglen. Nøglen bliver føjet til ved siden af intervals.icu-loginet og erstatter det aldrig, så intervals.icu's push-advarsler og kalender forbliver slået til. **{{label login.garminSheetSkip}}** udskyder Garmin til senere, og Garmin-forbindelsen under Kilder tilføjer den, når du vil.

| Data | intervals.icu | Garmin-nøgle | Begge |
| --- | --- | --- | --- |
| Aktiviteter | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Wellness | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Kalender | {{label login.compareKindCalendar}} | ingen | {{label login.compareKindCalendar}} |
| Advarsler | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## At hente filer ind

Start uden konto lander på **{{label importCollection.title}}**, som du også kan nå fra Indstillinger under **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Den tager FIT-, GPX- og TCX-filer, også gzippede, og arkiver med dem, alt sammen i ét valg, eller en hel mappe. Inde i en mappe eller et arkiv åbner den zip-, 7z- og tar-arkiver og gzip-, bzip2-, xz- og Zstandard-filer, selv om de ligger i hinanden, og den går efter, hvad en fil indeholder, når navnet er forkert. Filer, der allerede er i biblioteket, springes over. Veloq læser også hele kontoeksporter. En fil, der er delt med Veloq eller åbnet i den fra en anden app, går samme vej, uanset hvilket arkiv den kommer i.

## Fra en computer

**{{label login.importFromComputer}}**, under **{{label login.otherWays}}**, starter også uden konto, men åbner **{{label remoteLink.title}}**: en måde at koble en computers browser til telefonen og sende aktiviteter over. Siden om det findes under [Connect](../../connect/).

{{walk settings-linked-devices}}

## Andre måder at logge ind på

Under **{{label login.otherWays}}** ligger gendannelsen og nøglen ved siden af **{{label login.startBoth}}**, computerimporten og **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** henter et bibliotek tilbage fra en Veloq-backup. Se [backup og privatliv](../../data/).
- **{{label login.useApiKey}}** logger ind på intervals.icu med en nøgle, du kopierer fra dens udviklerindstillinger. Veloq tjekker den hos intervals.icu, før den gemmer den. Det er vejen ind, når OAuth ikke vil virke, med én ulempe: ingen push-notifikationer.

En telefon uden et sundhedslager får ingen start med sundhedslager. Tilføj Health Connect eller Apple Health bagefter fra **{{label settings.account}}**.

## Har du allerede et bibliotek?

Når du logger ud, bliver dit bibliotek på telefonen, og når du logger ind igen som den samme konto, fortsætter det, hvor det slap.
