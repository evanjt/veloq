---
title: Constants
description: Every figure behind routes and sections, with the file it is read from.
sidebar:
  order: 5
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Each figure below is read from the code when this site is built, so it cannot drift from the app.

## Matching routes

| What | Value |
|---|---|
| Mean distance that scores 100% | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Mean distance that scores 0% | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Lowest score that can group a pair of activities | {{fact matching.minMatchPercent}}% |
| Shortest activity that can be in a route | {{fact matching.minRouteMetres}} m |
| Largest length difference in a route | {{fact matching.lengthDifferencePercent}}% |
| Endpoint distance, and the size of a loop | {{fact matching.endpointMetres}} m |

## Detecting sections

| What | Value |
|---|---|
| Proximity | {{fact sections.proximityMetres}} m |
| Shortest section | {{fact sections.minLengthMetres}} m |
| Visits to be a section | {{fact sections.minVisits}} |

## Route records

| What | Value |
|---|---|
| Distance band around a route's median, cycling and running | {{fact routes.recordBandPercent}}% |
| Distance band, every other sport | {{fact routes.recordBandOtherPercent}}% |

## Timing a section

| What | Value |
|---|---|
| Projection that marks a time as an estimate | {{fact sections.estimatedFromMetres}} m |
| Best efforts listed per direction | {{fact sections.bestEfforts}} |

## Following a route

| What | Value |
|---|---|
| Distance at which an activity joins | {{fact routes.joinMetres}} m |
| Distance at which an activity is off the route | {{fact routes.offRouteMetres}} m, for {{fact routes.offRouteFixes}} positions in a row |
| Distance at which an activity is back | {{fact routes.returnMetres}} m |
| Distance along the route that decides direction | {{fact routes.directionMetres}} m |
| Heading change that makes a turn | {{fact routes.turnDegrees}} degrees |
| Distance a turn is added up over | {{fact routes.turnWindowMetres}} m |
