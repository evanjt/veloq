---
title: Dein eigenes Relay betreiben
description: Wie du Telefon und Computer über ein Relay, das du selbst betreibst, miteinander bekannt machst, was sich dadurch ändert und was bei Veloqs Relay bleibt.
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Veloqs Relay unter `{{fact hosts.relay}}` ist ein Helfer, der dein Telefon und einen Computer miteinander bekannt macht. Er sieht die Einrichtungsnachrichten und die Adressen beider Seiten, solange sie sich treffen, dann tritt er zur Seite, und deine Bibliothek läuft nie durch ihn hindurch. Wenn du ihn auch dafür lieber nicht nutzen möchtest, kannst du ein eigenes Relay betreiben.

## Was ein Relay tut

Es reicht Einrichtungsnachrichten zwischen zwei Geräten weiter, mehr nicht. Ein Relay trägt keine Bibliotheksdaten. Wenn die beiden Geräte nach der Vorstellung keinen direkten Weg finden, schlägt die Verknüpfung fehl.

## Eines betreiben

Starte auf einem Computer, den beide Geräte erreichen können:

```
veloq relay
```

Es gibt die Adresse aus, die du dem Telefon gibst, und sie endet mit einem Schrägstrich. `--listen` wählt Adresse und Port zum Lauschen, und ohne das nimmt das Relay jede Netzwerkadresse des Computers auf Port 8787.

Um das Relay ohne zweites Programm über TLS zu erreichen, gib ihm eine Zertifikatskette und den zugehörigen Schlüssel, beides PEM-Dateien:

```
veloq relay --cert chain.pem --key key.pem
```

Es bedient dann `wss` auf demselben Port und gibt dem Telefon eine `wss://`-Adresse, die du mit einem Namen eintragen musst, für den das Zertifikat ausgestellt ist. Nur eines der beiden anzugeben, wird abgelehnt. Das Relay erneuert oder holt keine Zertifikate, also starte es neu, nachdem du die Dateien ersetzt hast.

Öffne auf dem Telefon **{{label remoteLink.title}}**, dann **{{label remoteLink.advancedTitle}}**, und trage die Adresse unter **{{label remoteLink.relayLabel}}** ein. Das Telefon prüft sie und sagt **{{label remoteLink.relayAnswered}}** oder **{{label remoteLink.relayNoAnswer}}** Ein leeres Feld geht zurück zu Veloqs Relay. **{{label remoteLink.stunLabel}}** funktioniert genauso für den STUN-Server, als `host:port`.

{{walk settings-linked-devices}}

Eine Einladung trägt die Relay-Wahl des Telefons mit sich, damit sich beide Seiten am selben Ort treffen. Ein Computer, der mit `veloq pair --relay` ein eigenes Relay nennt, sagt es dem Telefon auf demselben Weg.

## Die Seite selbst bereitstellen

Die Connect-Seite besteht aus statischen Dateien, und du kannst auch sie selbst bereitstellen.

`veloq connect` stellt die Seite von deinem Computer aus bereit und öffnet sie in einem Browser. Es ist die Seite, mit der der Befehl gebaut wurde. Der Port bleibt bei {{fact connect.port}}, solange du keinen anderen angibst, denn ein Browser merkt sich seine Kopplung für jede Adresse, und ein Port, der sich ändert, finge jedes Mal ungekoppelt an. Eine Seite von deiner eigenen Adresse ist eine eigene Verknüpfung, getrennt von der, die du bei `veloq.fit/connect` angelegt hast. Wenn du bei jedem Besuch keine Webseite von einem Host laden möchtest, ist diese Kopie die richtige Wahl: Sie ändert sich nur, wenn du eine neue Version des Befehls installierst.

Jede Version hängt die Seite außerdem als Zip an, damit du sie auf einem eigenen Server bereitstellen kannst. Der Release-Workflow bescheinigt jede Datei, die er anhängt, also prüft `gh attestation verify <file> --repo <owner>/<repo>` einen Download dagegen. Eine mit `cargo install` aus der Crate-Registry gebaute Kopie ist nicht bescheinigt.

## Was bei Veloqs Helferserver bleibt

Zwei Dinge ziehen nicht zu deinem Relay um.

- **Weckrufe.** Ein eigenes Relay macht Geräte miteinander bekannt und hat keinen Weg für einen Weckruf. Das Telefon meldet seinen Weckruf nur bei Veloqs Helferserver an, und der beantwortet Weckanfragen nur für die Ursprünge, die er aufführt. Veloqs Helferserver beantwortet Weckrufe für die eigene Seite und für `veloq connect` auf seinem Standardport, unter `127.0.0.1` oder `localhost`. Eine Seite auf einem anderen Ursprung, auch diese Kopie auf einem Port deiner Wahl, kann ein geschlossenes Veloq nicht wecken und liest nur, solange die App auf dem Telefon offen ist. [Was die Verknüpfung sendet](../what-the-link-sends/) erklärt, wie Weckrufe funktionieren.
- **Eine Seite über https.** Eine über eine sichere Adresse geladene Seite kann nur sichere Sockets öffnen. Gib einer solchen Seite also ein Relay an einer `wss`-Adresse, indem du `veloq relay` mit `--cert` und `--key` startest oder einen TLS-Proxy davorsetzt.

Ein Relay, das du betreibst, ist nur so privat wie der Rechner, auf dem es läuft, und es kann die Einrichtungsnachrichten lesen, die die Adressen beider Seiten nennen. Die Bibliothek kann es nicht lesen, weil der Kanal zwischen den beiden Geräten verschlüsselt ist.
