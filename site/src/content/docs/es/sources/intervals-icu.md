---
title: intervals.icu
description: Qué aporta iniciar sesión con intervals.icu, cómo se mantiene al día y OAuth frente a una clave de API.
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icu es la fuente que más trae. Veloq no tiene cuenta propia ni un servidor que guarde tu entrenamiento: el inicio de sesión conecta la biblioteca de tu móvil con tu cuenta de intervals.icu, y las actividades se copian al móvil.

## Qué aporta

Actividades, bienestar, forma y fatiga, el calendario de entrenamiento, y tu perfil y zonas. El calendario se lee entero y se conserva en el teléfono. Lo que Veloq puede enviarle de vuelta, y cuándo, está en [intercambiar planes](../exchanging-plans/). Fitness, fatiga, forma y eFTP son cifras que calcula intervals.icu, así que quedan en blanco sin él. Las actividades nuevas llegan cuando intervals.icu las envía, y eso necesita el inicio de sesión con OAuth.

## El clima

La temperatura, la sensación térmica y el viento de una actividad son el clima que intervals.icu guarda para ella. intervals.icu los envía con la actividad, y Veloq los copia con el resto. Veloq no consulta ningún servicio del clima y no envía ninguna posición ni hora para obtenerlo. Una actividad para la que intervals.icu no guarda clima no muestra ninguno.

En una actividad, la tarjeta de condiciones lee **{{label activity.stats.weatherFromIntervals}}** cuando la temperatura es la de intervals.icu. Una temperatura marcada como de tu dispositivo es el propio sensor de la grabación, y la tarjeta la nombra así.

La página de trabajos en segundo plano da la misma respuesta para la sincronización y las descargas: **{{label backgroundJobs.page.source.weather}}**. Consulta [trabajos en segundo plano](../../data/background-jobs/).

## Dos formas de iniciar sesión

- **OAuth** es la forma habitual. Inicias sesión en la propia página de intervals.icu, Veloq pide acceso de lectura a tus actividades, bienestar, calendario y ajustes, y pide acceso de escritura a las actividades cuando la primera grabación quiere subirse, y acceso de escritura al calendario cuando activas **{{label planExchange.switch}}**. Al iniciar sesión solo pide acceso de lectura. El intercambio pasa por un pequeño relé que guarda el secreto de la app y ninguno de tus datos. Permite que intervals.icu envíe avisos push al móvil.
- **Una clave de API** es una clave que copias de los ajustes de tu intervals.icu. Veloq la comprueba con intervals.icu antes de guardarla. No puede recibir avisos push.

Abre la fuente desde tu lista **{{label sources.title}}** para pasar de una a otra. La que usaste se muestra en la página de la fuente.

{{gallery source-detail intervals}}

## Cuando borras una actividad allí

Una actividad que borras en intervals.icu desaparece del móvil en la siguiente sincronización, salvo que otra fuente también la tenga. Veloq guarda para ella una entrada de historial con su nombre, deporte, inicio, distancia y el motivo por el que se fue. La entrada se queda aunque la actividad ya no esté.

## Quitarlo

Quitar intervals.icu conserva todas las actividades y cifras que trajo. Un inicio de sesión con OAuth también se cierra en intervals.icu, lo que cierra la sesión de cualquier otro móvil que use la misma cuenta. Mira [quitar una fuente](../removing-a-source/).

Para saber qué te da una fuente que las otras no, mira [qué funciona sin intervals.icu](../advanced/without-intervals-icu/).
