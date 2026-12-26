---
title: Tiempo en zonas
description: De dónde salen las zonas de frecuencia cardiaca y de potencia de una actividad, y cómo se cuenta el tiempo en cada una.
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

La pestaña Gráficos de una actividad tiene **{{label activity.timeInHRZones}}** y **{{label activity.timeInPowerZones}}**: para cada zona, el rango que cubre y el tiempo y la proporción que pasaste en ella. Esta página dice de dónde salen esos rangos y esos tiempos.

{{walk activity-zones}}

## Zonas de frecuencia cardiaca

Cada zona es un rango de pulsaciones por minuto, escrito como su límite superior. Los límites vienen de la primera de estas fuentes que tenga alguno:

1. las zonas propias de la actividad, tal como se guardó;
2. las zonas del deporte en tus ajustes de deporte;
3. un valor por defecto: las zonas llegan hasta 0,6, 0,7, 0,8, 0,9 y 1,0 de la FC máxima.

Un límite pertenece a la zona que cierra, así que una lectura justo en un límite está en la zona inferior. Una lectura por encima del límite superior está en la zona superior. Una lectura que no es un número positivo no está en ninguna.

### Qué FC máxima

Las zonas por defecto necesitan una FC máxima, y la tarjeta dice cuál usó. Veloq toma la primera que tiene, en este orden:

1. el límite superior de las zonas propias de la actividad;
2. una cifra de un archivo o de un conector;
3. la FC máxima de tus ajustes de deporte para ese deporte;
4. un valor de reserva de {{fact zones.defaultMaxHr}} ppm.

La cabecera dice **{{label activity.zoneMaxFromActivity}}** o **{{label activity.zoneMaxFromSettings}}** para la primera y la tercera. Cuando se usó el valor de reserva, la tarjeta lo dice, "{{label activity.zoneMaxDefault}}", y enlaza a los ajustes de umbrales, porque {{label activity.zoneMaxDefaultHint}}.

### El tiempo en cada zona

Si la actividad trae su propio tiempo en cada zona, y esos tiempos suman algo, eso es lo que muestra la tarjeta. Si no, Veloq reparte el flujo de frecuencia cardiaca en las bandas, y cada lectura cuenta por el tiempo que se mantuvo. Las proporciones son números enteros que suman el total.

## Zonas de potencia

Las zonas de potencia son porcentajes del FTP de la actividad. Los límites superiores de las zonas se guardan como porcentajes de él, y la zona posterior al último límite no tiene tope. Los tiempos son los propios de la actividad, uno por zona. Una actividad sin FTP no tiene bandas de potencia, porque no hay nada de lo que tomar los porcentajes.
