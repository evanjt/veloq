---
title: At åbne en backup på en computer
description: At læse en forseglet backup eller en krypteret eksport med gendannelsesnøglen og uden telefon, med kommandoen veloq-unseal.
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

Du behøver ikke Veloq, eller en telefon, for at læse en forseglet backup. Du skal bruge filerne og gendannelsesnøglen. `veloq-unseal` er en lille kommando, der åbner dem og skriver dine aktiviteter ud som FIT-filer, som det meste træningssoftware læser.

Den læser det, en destination rummer, så få først filerne over på computeren: mappen **Veloq** på en WebDAV-server, den mappe, Veloq skrev til, eller en krypteret eksport, du lavede under **{{label backup.sectionExport}}**. En Google Drive-backup ligger i en skjult mappe, kun Veloq kan åbne, så lav en krypteret eksport i stedet for den. [Sådan forsegles backups](../how-backups-are-sealed/) siger, hvad hver fil er.

## At tjekke downloaden

Hver udgivelse lister SHA-256-fingeraftrykket af hver fil, den vedhæfter, i `SHA256SUMS`. I den mappe, du hentede til, tjekker du de filer, du har, med:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

En linje, der ender på `OK`, passer til den fil, udgivelsen blev bygget med. `FAILED` betyder, at filen blev ændret eller beskadiget, efter udgivelsen blev offentliggjort, så hent den igen, før du åbner en backup med den.

## At køre den

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` er en backupmappe, en krypteret eksport-zip eller én forseglet fil, og `OUTPUT_DIR` oprettes, hvis den ikke er der. Gendannelsesnøglen læses fra variablen `VELOQ_RECOVERY_KEY`, fra den fil, `--key-file` angiver, eller fra en prompt. Den tages aldrig fra kommandolinjen, hvor en procesliste og en shell-historik ville gemme den. Mellemrum, bindestreger og store og små bogstaver i nøglen er ligegyldige.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

Nøglen ovenfor er en pladsholder og åbner intet.

## Hvad der kommer ud

- Én fil for hver aktivitet, som backuppen rummer den: originalen, under sin egen endelse (`.fit`, `.gpx`, `.tcx` eller `.health.json`). En aktivitet uden original får en FIT-fil genopbygget fra de gemte rækker. En yderligere fil gemt ved siden af en original kommer ud som `<activity key>-<n>.<extension>`.
- `record.json`: dine strækningsnavne, redigeringer og indstillinger, læst fra den nyeste post i mappen. En mappe gemmer hver post, så værktøjet nævner den, det læste, og hvor mange ældre det sprang over. En post under et andet nøgle-id af den samme gendannelsesnøgle, som en gendannelse på en ny telefon efterlader, skrives i en mappe for sig opkaldt efter det nøgle-id.
- `activity.json`, når styrkepas, du optog, er med i backuppen.
- `wellness.json`, når wellnessrækker er med i backuppen.

En aktivitet, pakkerne kun rummer som Veloqs egne rækker, har hverken en original eller en FIT-fil, så intet eget skrives, og kommandoen lister dem til sidst. Alt, der er afvist, mangler eller er modsagt af listen over måneder, udskrives som et problem, og kommandoen afslutter med 1.

## Når den stopper

| Den siger | Det betyder |
|---|---|
| No sealed record was found | Mappen har pakker, men ikke posten. Posten bærer nøglens indpakning, så den skal ligge ved siden af dem |
| The recovery key does not open the sealed record | Nøglen er forkert, eller den hører til et andet bibliotek. En backup lavet før du skiftede nøgle, kræver den gamle |
| Holds no sealed objects | Inputtet har ingen forseglede filer i sig |

Exitkoderne er 0 for en ren kørsel, 1 for et problem og 2 for forkert brug eller ingen nøgle.
