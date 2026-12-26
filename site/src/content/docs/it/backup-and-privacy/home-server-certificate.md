---
title: Il certificato di un server di casa
description: Perché un server WebDAV o Nextcloud di casa può non superare il test di connessione, e come fidarti del suo certificato sul telefono.
sidebar:
  order: 11
translatedFrom: 5d1c96b637075478f3e48224be471f5843fab8d8
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

Un server WebDAV o Nextcloud che gestisci a casa può usare un certificato di cui il telefono non si fida. La sua autorità è una che il telefono non ha mai ricevuto. In quel caso **Test connection** dice:

> This server's certificate is not trusted by this phone.

Hai due strade. Usare un certificato di un'autorità pubblica, che non richiede di installare nulla. Oppure installare sul telefono il certificato dell'autorità che ha firmato quello del tuo server, come qui sotto.

## Su Android

1. Copia sul telefono il file del certificato dell'autorità.
2. Apri **Settings**, poi **Security**, poi **Encryption and credentials**.
3. Scegli **Install a certificate**, poi **CA certificate**, e seleziona il file.

Android si fida di un'autorità installata così per il tuo server di back-up. Non se ne fida mai per i servizi di Veloq, quindi un'autorità sul telefono non può leggere il traffico tra l'app e intervals.icu o veloq.fit.

## Su iPhone

1. Installa il profilo che contiene il certificato dell'autorità. Apri il file sul telefono e segui le indicazioni.
2. Apri **Settings**, poi **General**, poi **About**, poi **Certificate Trust Settings**, e attiva lì l'autorità.

## Poi riprova

Premi **Test connection** nel modulo WebDAV. Se segnala ancora il certificato, l'autorità non è quella che ha firmato il certificato del server, oppure il profilo o il file non è stato installato.
