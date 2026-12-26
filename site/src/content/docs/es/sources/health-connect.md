---
title: Health Connect
description: Traer entrenamientos y bienestar desde las apps de un teléfono Android a través de Health Connect.
sidebar:
  order: 5
translatedFrom: bca3fec3521cf8e0b85c7e3fb9baca57eb73fe46
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

En Android, Health Connect es donde las apps de tu teléfono ponen sus entrenamientos y cifras diarias. Veloq lee de ahí como una sola fuente, así que una actividad grabada por la app de un reloj o de ciclismo puede llegar a la biblioteca sin cuenta.

## Añadirlo

Añade Health Connect desde la lista **{{label sources.title}}** en la página de tu cuenta, con **{{label feed.emptyLibrary.addSource}}**. Veloq pregunta primero si copias selladas de sus datos pueden ir a tu almacenamiento de copias de seguridad, y luego Android pregunta qué tipos de datos compartir. Si no se da el acceso, la página de la fuente lo dice y te lleva a los ajustes del teléfono. Veloq solo lee y no declara ninguna escritura.

{{gallery sources-screen held}}

## Treinta días, salvo que permitas más

Por defecto Health Connect comparte los últimos 30 días. La página de la fuente lo dice mientras ese sea el límite. Permite los datos pasados en los ajustes del teléfono y vuelve a Veloq, que lee el permiso otra vez, y entra el historial más antiguo.

## Borrar un entrenamiento

Si borras un entrenamiento en la app de salud, también desaparece de Veloq, salvo que le hayas añadido algo. Quitar la fuente es distinto: todos los entrenamientos se quedan.

## Con otras fuentes

Las cifras de bienestar de un día pueden venir de Health Connect cuando intervals.icu y Garmin no tienen ninguna, y antes que Apple Health y los archivos. Mira [qué cifra gana](../advanced/which-figure-wins/) y [quitar una fuente](../removing-a-source/).
