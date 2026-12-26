---
title: Wann eine Zeit ein Rekord ist
description: Warum eine Aktivität auf einer Route oder einem Abschnitt eine persönliche Bestleistung aufgestellt hat oder nicht.
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Du bist eine Route oder einen Abschnitt schneller gefahren als vorher, und es gab keinen Rekord. Oder eine Aktivität, von der du erwartet hast, dass sie langsamer ist, hat einen bekommen. Diese Seite sagt, welche Zeiten zählen und warum.

{{diagram effort-counts-for-record}}

Ein Rekord ist dein schnellster gezählter Versuch in einer Richtung, für eine Sportart. Eine Aktivität in der anderen Richtung oder in einer anderen Sportart wird für sich gereiht.

Eine Durchfahrt außerhalb des Entfernungsbands wird nicht gereiht. Die Tabelle der Runden markiert sie mit „Outside the distance band“, und sie bleibt gelistet.

{{walk section-laps-outside-band}}

## Auf einem Abschnitt

Jede gezeitete Durchfahrt zählt. Eine Durchfahrt ist gezeitet, wenn du das Tor an jedem Ende des Abschnitts erreichst, eines quer über seine Linie am Start und eines am Ziel. Eine Durchfahrt, die nie beide Tore erreicht, hat keine Zeit, sie wird also gezeichnet, aber nicht gereiht. [Einen Abschnitt lesen](../../reading-a-section/) zeigt, wie eine Durchfahrt behandelt wird, die zu früh aufhört.

Ein Abschnitt hat keine Entfernungsgrenze, denn seine beiden Tore legen die Strecke fest, die gezeitet wird.

## Auf einer Route

Eine Route wird über eine ganze Aktivität gezeitet, eine Aktivität, die eine Ecke abgeschnitten hat, würde den Rekord also schlagen, weil sie weniger Strecke gefahren ist. Um das zu verhindern, zählt ein Versuch für den Rekord einer Route nur, wenn seine Entfernung nah an der üblichen Entfernung der Route liegt.

Die übliche Entfernung ist der Median der Entfernungen der Versuche der Route in dieser Sportart und Richtung. Das Band darum beträgt {{fact routes.recordBandPercent}} % für Radfahren und Laufen und {{fact routes.recordBandOtherPercent}} % für jede andere Sportart. Der Rand gehört dazu.

Ein Beispiel: Eine Schleife, deren Versuche einen Median von 40 km haben und die mit dem Rad gefahren wird, hat ein Band von 38 bis 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Versuch | Entfernung | Zählt |
|---|---|---|
| Abgekürzt | 38.5 km | Nein, außerhalb des Bands, wird also gezeichnet, nimmt aber nie den Rekord <!-- figure: an attempt in the worked example --> |
| Wie üblich gefahren | 40.2 km | Ja <!-- figure: an attempt in the worked example --> |
| Mit einem kleinen Umweg | 41 km | Ja <!-- figure: an attempt in the worked example --> |
| Der lange Weg | 43 km | Nein <!-- figure: an attempt in the worked example --> |

Ein Versuch außerhalb des Bands steht weiter in deiner Liste, mit seiner eigenen Zeit. Er kann nur nicht dein Rekord sein.

## Gleichstand und zwei Runden

Zwei Versuche mit derselben Zeit reihen den älteren zuerst, denn er hat die Marke zuerst gesetzt. Zwei Runden einer Ausfahrt werden in der Reihenfolge gereiht, in der sie gefahren wurden.

## Wenn sich die Regel ändert

Ändert eine Version, was als Durchfahrt zählt, zählt die App beim nächsten Öffnen jeden Abschnitt neu und zeigt die alten Zahlen, bis die neuen bereit sind.
