---
title: Apple Health
description: Traer entrenamientos y, si quieres, bienestar desde Apple Health en un iPhone.
sidebar:
  order: 4
translatedFrom: 0c90fa1fb0e31cb62a27f20948f328ce1c0b1476
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

En un iPhone, Apple Health es una fuente propia. Guarda los entrenamientos de tu reloj y de otras apps, y Veloq los lee en la biblioteca con sus rutas, frecuencia cardiaca, potencia, cadencia, velocidad y distancia.

## Añadirlo

Añade Apple Health desde la lista de **{{label sources.title}}** en la página de tu cuenta, con **{{label feed.emptyLibrary.addSource}}**. Veloq pregunta antes de que lo haga el teléfono: copias selladas de tus datos de Apple Health pueden ir al almacenamiento de copias de seguridad que elegiste, y nada de lo que hay allí se puede leer sin tu clave de copia. Luego el teléfono pregunta qué tipos de datos compartir. Puedes permitir menos, y Veloq lee solo lo que permitas.

{{gallery sources-screen held}}

## El bienestar es un segundo interruptor

Los entrenamientos vienen con la fuente. El bienestar, es decir, la frecuencia cardiaca en reposo, la VFC, el sueño, el peso corporal y los pasos, es un interruptor en la página de la fuente, porque mucha gente ya recibe eso de Garmin o de intervals.icu. Con él activado, Apple Health es una de las fuentes de las que un día de bienestar puede tomar una cifra, clasificada después de intervals.icu, Garmin y Health Connect. [Qué cifra gana](../advanced/which-figure-wins/) tiene el orden.

## Borrar un entrenamiento

Veloq lee y no escribe nada de vuelta. Si borras un entrenamiento en la app de salud, desaparece también de Veloq, salvo que le hayas añadido algo. Quitar la fuente es distinto: todos los entrenamientos se quedan.

Mira [quitar una fuente](../removing-a-source/).
