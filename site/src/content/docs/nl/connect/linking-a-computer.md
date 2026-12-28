---
title: Een computer koppelen
description: Scan één code en een browser kan je bibliotheek lezen. Waarop je aan elk uiteinde tikt, wat je wordt gevraagd en hoe je het ongedaan maakt.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect zet je bibliotheek in een browser op een computer, terwijl de bibliotheek zelf op je telefoon blijft. Koppelen is de ene stap die eerst moet gebeuren. Het kost een minuut, en er is geen account om aan te maken.

## Op de computer

Open **veloq.fit/connect** in een actuele Chrome, Edge of Firefox. De pagina toont een QR-code en drie stappen.

{{walk connect-link}}

## Op de telefoon

Open **{{label settings.groupKeeps}}** in Instellingen, dan **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Tik op **{{label remoteLink.link}}**. De camera opent als **{{label remoteLink.scanTitle}}**. Richt hem op de code op de computer. De telefoon accepteert een code {{fact link.pairingSeconds}} seconden lang en één keer. De pagina tekent een nieuwe terwijl hij wacht, en een code die al is gebruikt of verlopen is wordt geweigerd.

## Wat je wordt gevraagd

Voordat er iets wordt gedeeld vraagt de telefoon wat de browser mag doen. Je bibliotheek lezen wordt altijd gegeven. De andere zijn schakelaars, getoond voor de rechten die de browser vroeg, en de pagina vraagt om alle. Bewerken en importeren staan standaard aan, en verwijderen staat uit:

- **{{label remoteLink.allowEdit}}** laat hem hernoemen en instellingen en secties wijzigen.
- **{{label remoteLink.allowImport}}** laat hem activiteitenbestanden binnenhalen.
- **{{label remoteLink.allowDelete}}** laat hem secties, krachttrainingen en labels verwijderen. Geen recht verwijdert een activiteit.

Tik op **{{label remoteLink.confirm}}** om te koppelen, of **{{label remoteLink.decline}}** om te stoppen. De browser wordt genoemd naar merk en systeem, zoals Chrome op Windows. Je kunt hem daarna hernoemen.

Nadat de koppeling is gemaakt kan de telefoon vragen of Veloq meldingen mag sturen. Zo vraagt een gekoppelde browser de telefoon wat er veranderd is als Veloq niet open is.

Een dag nadat een computer is gekoppeld plaatst de telefoon één melding die hem noemt en de dag waarop hij werd gekoppeld. Erop tikken opent de pagina van die computer, waar {{label remoteLink.remove}} staat. De computer verwijderen annuleert de melding.

## Wat hij kan zien

Een gekoppelde browser kan alles in je bibliotheek lezen wat zijn rechten toestaan, en de telefoon toont wie er leest terwijl het gebeurt. Er is geen kopie op een Veloq-server. Standaard bewaart de pagina een kopie in de browser, zodat hij nog opent als de telefoon weg is, en het accountmenu heeft een schakelaar om er geen te bewaren. De kopie is versleuteld onder een sleutel in dezelfde browseropslag, dus ze is zo privé als het account en de schijf van die computer: wie die browser kan gebruiken, kan haar lezen. Koppel op een gedeelde computer voor één sessie, of zet de kopie uit. Het detail van wat over de koppeling gaat staat in [wat de koppeling verstuurt](../advanced/what-the-link-sends/).

## Hoe lang het duurt

Een koppeling verloopt na {{fact link.idleDays}} dagen zonder verbinding, en elke verbinding vernieuwt hem. Een computer die je elke week gebruikt blijft gekoppeld. Een die je een seizoen laat staan vraagt om een nieuwe scan.

## Een koppeling weghalen

Beide uiteinden kunnen hem beëindigen.

- Open op de computer het accountmenu en kies **{{label connectPage.unlink}}**. Zolang de telefoon verbonden is biedt een vak aan hem ook van de telefoon te verwijderen; anders laat de telefoon de browser vallen als zijn koppeling verloopt, of verwijder je hem daar. De pagina wist in beide gevallen zijn sleutels en zijn kopie.
- Open op de telefoon **{{label remoteLink.title}}**, kies het apparaat en **{{label remoteLink.remove}}**. De pagina wist zijn kopie de volgende keer dat hij de telefoon bereikt, of als de koppeling verloopt.

Niets op je telefoon wordt door een van beide verwijderd.

Een verwijderde computer verhuist naar **{{label remoteLink.removedTitle}}** onderaan de lijst, met wat hij veranderde. Zijn naam blijft tot {{fact link.removedKeepDays}} dagen staan, tenzij je op **{{label remoteLink.removedClear}}** tikt. Verwijderingen, imports en exports die hij deed blijven ook {{fact link.removedKeepDays}} dagen staan.

## Als hij niet wil koppelen

Zie [als de koppeling niet tot stand komt](../when-the-link-does-not-form/).
