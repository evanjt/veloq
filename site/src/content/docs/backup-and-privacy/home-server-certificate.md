---
title: A home server's certificate
description: Why a WebDAV or Nextcloud server at home can fail the connection test, and how to trust its certificate on your phone.
sidebar:
  order: 11
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

A WebDAV or Nextcloud server you run at home can use a certificate that your phone does not trust. Its authority is one the phone was never given. When that happens, **Test connection** says:

> This server's certificate is not trusted by this phone.

You have two ways past it. Use a certificate from a public authority, which needs nothing installed. Or install the certificate of the authority that signed your server's certificate on the phone, as below.

## On Android

1. Copy the authority's certificate file onto the phone.
2. Open **Settings**, then **Security**, then **Encryption and credentials**.
3. Choose **Install a certificate**, then **CA certificate**, and pick the file.

Android trusts an authority installed this way for your backup server. It never trusts it for Veloq's own services, so an authority on the phone cannot read the traffic between the app and intervals.icu or veloq.fit.

## On iPhone

1. Install the profile that holds the authority's certificate. Open the file on the phone and follow the prompts.
2. Open **Settings**, then **General**, then **About**, then **Certificate Trust Settings**, and switch the authority on there.

## Then test again

Press **Test connection** on the WebDAV form. If it still reports the certificate, the authority is not the one that signed the server's certificate, or the profile or file was not installed.
