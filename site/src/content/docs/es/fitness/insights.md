---
title: La pestaña Insights
description: Qué son las tarjetas de Insights, por qué estas y no otras, y qué hacer cuando una te sorprende.
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** es una lista corta de cosas que vale la pena saber sobre tu entrenamiento de esta semana. No es un feed. Hay pocas tarjetas, y cada una dice qué vio y muestra cómo llegó ahí.

{{walk tab-insights}}

Todo lo que aparece se calcula con reglas fijas en tu propio teléfono. No hay un modelo adivinando por ti ni un servidor vigilando. Una regla se cumple o no se cumple.

## Arriba del todo

La cabecera de la lista muestra tu entrenamiento planificado de hoy, o el de mañana cuando hoy no tiene, y tus propias líneas del plan para el día. Bajo el entrenamiento también cuenta los récords de sección que lograste esta semana. Tu forma y su zona están en la página Forma física y en el Feed. Una pequeña insignia **{{label insights.beta}}** en la esquina sigue en la pestaña, porque las tarjetas aún se están afinando.

## Las tarjetas

Verás algunas de estas, según lo que hayas hecho:

- **Un récord de sección:** una nueva mejor marca en una sección que has recorrido en bici o a pie al menos tres veces. La fila dice de cuántos esfuerzos es la más rápida, y nombra el mes y el año de la marca que superó cuando esa se logró hace más de un año. Un récord de ruta también necesita tres intentos.
- **Frecuencia cardiaca a un ritmo igual:** en una sección que haces a menudo, si tu frecuencia cardiaca para el mismo esfuerzo ha cambiado, comparando tus últimas actividades allí con las anteriores. La tarjeta dice qué actividades comparó. Necesita una buena racha de actividades antes de decir en qué dirección, y no dice nada cuando el cambio es pequeño.
- **Tu forma ha subido desde tu récord:** un récord que lograste hace un tiempo, en un día en que estabas menos en forma que hoy.
- **Un hito de forma física:** tu FTP estimado, o tu velocidad crítica, ha cambiado lo bastante como para mencionarlo, frente a una lectura de entre 30 y 112 días antes. La tarjeta lleva la fecha del día en que la lectura cruzó su umbral y se va a los 28 días.
- **VFC:** cómo está esta semana frente a la anterior. Cuando hay suficientes lecturas en la semana, esta tarjeta siempre da una respuesta, y "sin cambio claro" es una respuesta válida.
- **Esta semana frente a la anterior:** cuando la diferencia es lo bastante grande como para importar.
- **Una tendencia de sección o una tarjeta de ruta:** vas más rápido o más lento en un tramo al que sigues volviendo.
- **Una sección cambió:** el detector recortó de nuevo, dividió, fusionó, disolvió o reemplazó una de tus secciones en las últimas dos semanas, o una ruta se fusionó con otra o se disolvió. La tarjeta dice qué se movió y, cuando lo sabe, por qué, y abre esa entrada en el historial. Los recortes mínimos y las primeras detecciones no entran.
- **Equilibrio de fuerza y progresión de fuerza:** mira [Fuerza y el mapa muscular](../strength-and-the-muscle-map/).

## Por qué estas

No se muestra toda tarjeta que se cumple. A cada una se le da una puntuación según lo reciente que es, cuántos esfuerzos hay detrás, si nombra una cifra, un lugar y una fecha, y si te compara contigo mismo. Ganan las mejores, y ningún tipo llena la lista. Un día sin nada que decir muestra pocas tarjetas. Es a propósito.

Toca una tarjeta para ver la cifra, su historial y los datos que la respaldan. **{{label insights.howCalculated}}** muestra el método, y una tarjeta de sección muestra además sus términos de clasificación, como **{{label insights.ranking.recency.label}}** y **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** en la cabecera explica la pestaña en la que estás.

## Cuatro subpestañas

**{{label insights.title}}** comparte la pestaña con **{{label insights.strength}}** (cuando tu biblioteca tiene trabajo de fuerza), **{{label trainingScreen.routes}}** y **{{label trainingScreen.sections}}** (mientras la coincidencia de rutas está activada).

[Cómo se eligen los insights](../advanced/how-insights-are-chosen/) da la puntuación.
