---
title: Een back-up op een computer openen
description: Een verzegelde back-up of versleutelde export lezen met de herstelsleutel en zonder telefoon, met het commando veloq-unseal.
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

Voor een verzegelde back-up heb je Veloq of een telefoon niet nodig. Je hebt de bestanden en de herstelsleutel nodig. `veloq-unseal` is een klein commando dat ze opent en je activiteiten uitschrijft als FIT-bestanden, die de meeste trainingssoftware leest.

Het leest wat een bestemming bevat, dus zet de bestanden eerst op de computer: de map **Veloq** van een WebDAV-server, de map waar Veloq naartoe schreef, of een versleutelde export die je maakte onder **{{label backup.sectionExport}}**. Een Google Drive-back-up staat in een verborgen map die alleen Veloq kan openen, dus maak daarvoor een versleutelde export. [Hoe back-ups worden verzegeld](../how-backups-are-sealed/) zegt wat elk bestand is.

## De download controleren

Elke release noemt in `SHA256SUMS` de SHA-256-controlesom van elk bestand dat erbij hoort. Controleer in de map waar je downloadde de bestanden die je hebt met:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Een regel die op `OK` eindigt komt overeen met het bestand waarmee de release is gebouwd. `FAILED` betekent dat het bestand is veranderd of beschadigd nadat de release was gepubliceerd. Download het dan opnieuw voordat je er een back-up mee opent.

## Het draaien

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` is een back-upmap, een versleutelde exportzip of één verzegeld bestand, en `OUTPUT_DIR` wordt gemaakt als hij er niet is. De herstelsleutel wordt gelezen uit de variabele `VELOQ_RECOVERY_KEY`, uit het bestand dat `--key-file` noemt, of uit een prompt. Hij wordt nooit van de opdrachtregel genomen, want een proceslijst en je shellgeschiedenis zouden hem bewaren. Spaties, koppeltekens en hoofdletters in de sleutel doen er niet toe.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

De sleutel hierboven is een plaatsaanduiding en opent niets.

## Wat eruit komt

- Eén bestand per activiteit, zoals de back-up het bevat: het origineel, met zijn eigen extensie (`.fit`, `.gpx`, `.tcx` of `.health.json`). Een activiteit zonder origineel krijgt een FIT-bestand dat is herbouwd uit de opgeslagen rijen. Een ander bestand dat naast een origineel is bewaard komt eruit als `<activity key>-<n>.<extension>`.
- `record.json`: je sectienamen, bewerkingen en instellingen, gelezen uit het nieuwste record in de map. Een map bewaart elk record, dus de tool noemt het record dat hij las en hoeveel oudere hij oversloeg. Een record onder een andere sleutel-id van dezelfde herstelsleutel, zoals een herstel op een nieuwe telefoon achterlaat, wordt weggeschreven in een eigen map die naar die sleutel-id is genoemd.
- `activity.json`, als er krachttrainingen die je opnam in de back-up zitten.
- `wellness.json`, als er welzijnsrijen in de back-up zitten.

Een activiteit die de packs alleen als Veloqs eigen rijen bevatten heeft geen origineel en geen FIT-bestand, dus er wordt niets voor haar geschreven, en het commando noemt ze aan het eind. Alles wat is geweigerd, ontbreekt of wordt tegengesproken door de lijst met maanden wordt als probleem getoond, en het commando sluit af met 1.

## Als het stopt

| Het zegt | Het betekent |
|---|---|
| No sealed record was found | De map bevat packs maar geen record. Het record draagt de wrap van de sleutel, dus het moet ernaast staan |
| The recovery key does not open the sealed record | De sleutel is fout, of hoort bij een andere bibliotheek. Een back-up van voor je de sleutel wijzigde heeft de oude nodig |
| Holds no sealed objects | De invoer bevat geen verzegelde bestanden |

De afsluitcodes zijn 0 voor een schone run, 1 voor een probleem en 2 voor verkeerd gebruik of geen sleutel.
