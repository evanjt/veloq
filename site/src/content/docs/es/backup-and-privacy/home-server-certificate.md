---
title: El certificado de un servidor en casa
description: Por qué un servidor WebDAV o Nextcloud en casa puede fallar la prueba de conexión, y cómo confiar en su certificado en tu teléfono.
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

Un servidor WebDAV o Nextcloud que tienes en casa puede usar un certificado en el que tu teléfono no confía. Su autoridad es una que nunca se le dio al teléfono. Cuando pasa eso, **Test connection** dice:

> This server's certificate is not trusted by this phone.

Tienes dos formas de salir del problema. Usa un certificado de una autoridad pública, que no necesita instalar nada. O instala en el teléfono el certificado de la autoridad que firmó el certificado de tu servidor, como se explica abajo.

## En Android

1. Copia el archivo del certificado de la autoridad al teléfono.
2. Abre **Settings**, luego **Security**, luego **Encryption and credentials**.
3. Elige **Install a certificate**, luego **CA certificate**, y escoge el archivo.

Android confía en una autoridad instalada así para tu servidor de copias de seguridad. Nunca confía en ella para los servicios propios de Veloq, así que una autoridad en el teléfono no puede leer el tráfico entre la app e intervals.icu o veloq.fit.

## En iPhone

1. Instala el perfil que contiene el certificado de la autoridad. Abre el archivo en el teléfono y sigue las indicaciones.
2. Abre **Settings**, luego **General**, luego **About**, luego **Certificate Trust Settings**, y activa ahí la autoridad.

## Luego prueba otra vez

Pulsa **Test connection** en el formulario de WebDAV. Si sigue avisando del certificado, la autoridad no es la que firmó el certificado del servidor, o el perfil o el archivo no se instaló.
