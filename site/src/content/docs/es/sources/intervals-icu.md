---
title: intervals.icu
description: Qué aporta iniciar sesión con intervals.icu, cómo se mantiene al día y OAuth frente a una clave de API.
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu es la fuente que más trae. Veloq no tiene cuenta propia ni un servidor que guarde tu entrenamiento: el inicio de sesión conecta la biblioteca de tu móvil con tu cuenta de intervals.icu, y las actividades se copian al móvil.

## Qué aporta

Actividades, bienestar, forma y fatiga, el calendario de entrenamiento, y tu perfil y zonas. Fitness, fatiga, forma y eFTP son cifras que calcula intervals.icu, así que quedan en blanco sin él. Las actividades nuevas llegan cuando intervals.icu las envía, y eso necesita el inicio de sesión con OAuth.

## Dos formas de iniciar sesión

- **OAuth** es la forma habitual. Inicias sesión en la propia página de intervals.icu, Veloq pide acceso de lectura a tus actividades, bienestar, calendario y ajustes, y pide acceso de escritura solo cuando la primera grabación quiere subirse. El intercambio pasa por un pequeño relé que guarda el secreto de la app y ninguno de tus datos. Permite que intervals.icu envíe avisos push al móvil.
- **Una clave de API** es una clave que copias de los ajustes de tu intervals.icu. Veloq la comprueba con intervals.icu antes de guardarla. No puede recibir avisos push.

Abre la fuente desde tu lista **{{label sources.title}}** para pasar de una a otra. La que usaste se muestra en la página de la fuente.

{{gallery source-detail intervals}}

## Cuando borras una actividad allí

Una actividad que borras en intervals.icu desaparece del móvil en la siguiente sincronización, salvo que otra fuente también la tenga. Veloq guarda para ella una entrada de historial con su nombre, deporte, inicio, distancia y el motivo por el que se fue. La entrada se queda aunque la actividad ya no esté.

## Quitarlo

Quitar intervals.icu conserva todas las actividades y cifras que trajo. Un inicio de sesión con OAuth también se cierra en intervals.icu, lo que cierra la sesión de cualquier otro móvil que use la misma cuenta. Mira [quitar una fuente](../removing-a-source/).

Para saber qué te da una fuente que las otras no, mira [qué funciona sin intervals.icu](../advanced/without-intervals-icu/).
