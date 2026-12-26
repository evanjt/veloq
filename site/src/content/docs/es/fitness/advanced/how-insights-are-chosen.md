---
title: Cómo se eligen los insights
description: Qué hace que aparezca una tarjeta en Insights, cómo se ordenan las tarjetas entre sí y por qué algunas se dejan fuera.
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights es una lista corta. Veloq mira tu biblioteca buscando cosas que valga la pena decir, descarta las que están caducadas o poco respaldadas, ordena lo que queda y muestra las mejores. Todo son reglas dentro del motor de la app, aplicadas a tus propios datos. No interviene ningún modelo y nada sale del teléfono.

{{diagram insight-is-chosen}}

## Filtros

Una tarjeta tiene que pasar dos comprobaciones antes de puntuarse.

**Suficientemente reciente.** El hecho detrás de una tarjeta tiene que haber ocurrido hace poco. La ventana de una tarjeta es de {{fact insights.asked.activeWindowDays}} días salvo que tenga la suya:

| Tarjeta                  | Ventana                                                                           |
| ------------------------ | --------------------------------------------------------------------------------- |
| Un récord reciente en una sección | Los últimos {{fact insights.recentPrWindowDays}} días                   |
| Una sección que cambió   | Los últimos {{fact insights.sectionChangeWindowDays}} días                        |
| Una semana frente a la anterior | Esta semana                                                                |
| Un récord que podrías batir | El fitness cruzó el aumento en los últimos {{fact insights.staleCrossingWindowDays}} días |

Un récord que podrías batir se ofrece cuando tu fitness acaba de subir un {{fact insights.staleMinGainPercent}} % por encima de su nivel el día en que lograste el récord, y no estaba tan por encima hace {{fact insights.staleCrossingWindowDays}} días. El récord tiene como mucho {{fact insights.staleRecordMaxAgeDays}} días, la sección se hizo por última vez hace al menos {{fact insights.staleThresholdDays}} días, y la última lectura de eFTP o de velocidad crítica es de hace no más de {{fact insights.staleCrossingWindowDays}} días. No se ofrece un fitness que se asentó por encima de un récord antiguo hace mucho.

**Suficientemente repetido.** Una tendencia necesita suficientes esfuerzos detrás para ser una tendencia. Una tendencia de frecuencia cardiaca a un ritmo equivalente toma un esfuerzo de cada actividad en una sección, y compara tus últimas {{fact insights.efficiencyRecentBlock}} actividades ahí con hasta {{fact insights.efficiencyBaselineBlock}} anteriores, ninguna de más de {{fact insights.efficiencyOldestDays}} días. Necesita {{fact insights.efficiencyComparisonActivities}} actividades antes de dar una dirección, y con menos actividades de las que caben en los dos bloques, los bloques son más pequeños. Una página de sección dibuja en cambio el rango que eliges. Un récord que podrías batir necesita al menos {{fact insights.staleMinTraversals}} pasadas anteriores, y un récord reciente en una sección al menos {{fact insights.recentPrMinOutings}} salidas por la sección.

## La puntuación

Cada tarjeta que pasa se puntúa. Los términos se suman, y el mayor es la propia prioridad de la tarjeta:

| Término           | Qué da                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Prioridad         | {{fact insights.priorityStep}} por cada escalón que la prioridad de la tarjeta está por debajo de seis, así que la prioridad más alta puntúa más |
| Confianza         | Hasta {{fact insights.confidenceWeight}}, en proporción a los esfuerzos detrás de la tarjeta                         |
| Tipo de tarjeta   | Una base según el tipo, más alta para un récord de sección y una tendencia de frecuencia cardiaca, más baja para una semana frente a la anterior |
| Concreción        | Más cuando la tarjeta nombra una cifra, un lugar y una fecha distinta de la de hoy, en el idioma en que se lea       |
| Contra ti mismo   | {{fact insights.temporalSelfBonus}} para una tarjeta que te compara con tu propio pasado                             |
| Señal             | Lo máximo cuando el cambio está entre media y dos desviaciones estándar de tu propia dispersión, menos por encima, nada por debajo |
| Relevancia de la sección | Hasta {{fact insights.rankingWeight}}, para una tarjeta sobre una sección que el motor valora mucho           |

La confianza es el número de esfuerzos dividido por el número con el que ese tipo de tarjeta está tan segura como puede estar, limitado a uno. Ese número cambia según el tipo de tarjeta, así que una tendencia sobre dos esfuerzos queda por debajo de la misma tendencia sobre diez. Una tarjeta sin esfuerzos que contar, como una sección que se recortó de nuevo, no recibe ninguna confianza y se ordena por su prioridad y su tipo.

### Relevancia de la sección

La relevancia de una sección mezcla cuatro cosas. La actualidad pesa más: decae con los días desde la última vez que se recorrió la sección, con una constante de tiempo de unos seis meses. La mejora viene después, la mediana de tus últimos tres esfuerzos frente a los tres anteriores, sin contar ninguno más de {{fact routes.trendReachDays}} días más antiguo que el último, y la hoja nombra el mes al que llega la comparación. La rareza es cuánto se aleja tu último esfuerzo de lo habitual, y la dedicación es cuántas veces recorres la sección frente a la que más recorres. La hoja de una tarjeta de sección las lista en **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} y {{label insights.ranking.engagement.label}}.

## Qué se conserva

La lista conserva como máximo {{fact insights.maxTotal}} tarjetas. No se conservan más de {{fact insights.maxPerCategory}} de un mismo tipo, con sitio para un tercer récord de sección. En total aparecen como máximo {{fact insights.sectionStories}} historias de sección, y se deja fuera una historia sobre una sección que un récord reciente o una historia más fuerte ya cubre. Si un tipo tiene un empeoramiento entre sus plazas y una mejora esperando fuera de ellas, la mejora ocupa el lugar del empeoramiento.

## Cuándo aparece una tarjeta

Algunos de los desencadenantes son umbrales simples:

- Hito de fitness: tu FTP estimado sube {{fact insights.ftpRiseWatts}} vatios o baja {{fact insights.ftpFallWatts}} frente a una lectura de 30 a 112 días antes. La tarjeta lleva la fecha del día en que la lectura cruzó su umbral y desaparece a los 28 días. En carrera y natación cuenta cualquier mejora que pase la banda muerta de ritmo, o una pérdida del {{fact insights.paceFallPercent}} por ciento.
- Récord de sección: una mejor marca nueva en una sección. La fila dice de cuántos esfuerzos es la más rápida, y nombra el mes y el año de la marca que superó cuando esa se logró hace más de un año. Un récord de ruta necesita tres intentos.
- Semana frente a la anterior: el cambio llega al {{fact insights.volumeChangePercent}} por ciento.
- Tendencia de frecuencia cardiaca: necesita un cambio de más de {{fact insights.efficiencyMargins}} veces su intervalo del 95 por ciento, más del {{fact insights.efficiencyChangePercent}} por ciento de tu frecuencia cardiaca media, y al menos {{fact insights.efficiencyMinHrChangeBpm}} ppm una vez redondeado. Cuenta como nueva solo cuando una actividad cayó en la sección en los últimos {{fact insights.efficiencyNewClaimDays}} días y el mismo cambio no estaba ya {{fact insights.efficiencyNewClaimDays}} días antes. Las tendencias de frecuencia cardiaca se ordenan por la fuerza de su evidencia, apunten hacia donde apunten.
- Variabilidad de la frecuencia cardiaca: se lee sobre los últimos {{fact insights.hrvWindowDays}} días, y siempre dice algo, incluso que no hay un cambio claro.
- Fuerza: un mes con al menos {{fact insights.strengthMinSets}} series con peso. [Cifras de fuerza](../strength-figures/) explica cómo se lee un equilibrio o una progresión.

La hoja de cualquier tarjeta tiene **{{label insights.howCalculated}}**, que da el método detrás de esa tarjeta.

{{walk insight-sheet}}

## Ver lo que se dejó fuera

Tras cada sincronización, Veloq guarda qué tarjetas mostró la lista y cuáles dejó fuera, y la regla que dejó fuera a cada una. Una tarjeta dejada fuera aparece en **{{label backgroundJobs.log.title}}** con la regla al lado. Las tarjetas que se mostraron se listan cuando activas las entradas silenciosas. Una copia de seguridad lleva estas filas y cerrar sesión las borra.
