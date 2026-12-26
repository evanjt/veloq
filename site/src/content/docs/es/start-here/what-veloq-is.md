---
title: Qué es Veloq
description: Qué hace Veloq con tus actividades, qué guarda y dónde lo guarda.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq lee tus actividades y te las muestra con más detalle que el lugar de donde vinieron. Las dibuja en un mapa, cuenta el tiempo en cada zona y se fija en los caminos y las subidas a los que sigues volviendo. La carga, el fitness, la fatiga y la forma vienen de intervals.icu, así que sin una cuenta de intervals.icu no se muestran.

Está construido alrededor de una idea: los números son tuyos y viven en tu móvil.

## Qué guarda

Todo va a una **biblioteca**, un archivo de base de datos dentro del almacenamiento propio de la app. Actividades, bienestar, secciones, ajustes y los cálculos hechos con ellos están ahí. No hay cuenta de Veloq ni un servidor de Veloq que guarde tu entrenamiento. Dos piezas pequeñas están alojadas: el relé que termina un inicio de sesión en intervals.icu (guarda el secreto de la app, no tus datos) y los tokens push que permiten que las notificaciones encuentren tu móvil.

Las secciones y las rutas también se calculan en el móvil, a partir de trazados que ya tienes. Mira [rutas y secciones](../../routes-and-sections/).

## De dónde vienen las actividades

Una biblioteca se puede llenar desde más de un lugar, y ninguno es obligatorio:

- **intervals.icu**, la fuente más completa. Veloq no está afiliado a él. Trae el calendario planificado, tu perfil y sus propias cifras.
- **Una clave de Garmin**, para las actividades de Garmin sin una cuenta de intervals.icu.
- **Archivos** que importas: FIT, GPX, TCX y exportaciones de cuentas completas.
- **Health Connect** o **Apple Health**, donde el móvil los ofrece.
- **Grabar** una actividad en el propio Veloq.

La página siguiente, [formas de entrar](../ways-in/), te guía por las opciones.

## Qué necesita

Veloq funciona en Android {{fact os.androidMin}} y posteriores, y en iOS {{fact os.iosMin}} y posteriores.

## Qué leer después

Si quieres mirar antes de lanzarte, prueba [la demo](../the-demo/). Si ya sabes lo que quieres, ve a [formas de entrar](../ways-in/).
