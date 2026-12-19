---
title: How routes are matched
description: How a pair of activities is judged to be the same route, with the distances and percentages.
sidebar:
  order: 2
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

A route is a group of whole activities. A pair of activities is put in a group when every test below passes.

{{diagram ride-becomes-route}}

## The tests, in order

1. **Length.** Each activity is at least {{fact matching.minRouteMetres}} metres long.
2. **Similar length.** The two lengths differ by no more than {{fact matching.lengthDifferencePercent}} percent of the longer one.
3. **Endpoints.** The start and end of one lie within {{fact matching.endpointMetres}} metres of the start and end of the other, either way round. A loop, whose start and end are within that distance of each other, is allowed to start anywhere on the loop, as long as each start lies near the other activity's path.
4. **Shape.** Both activities are resampled and each is measured against the other.

## The shape score

For each point of one activity, take the distance to the nearest point of the other. The mean of those distances is the average minimum distance. It is taken both ways and the two results are averaged.

The score is then a straight line between two distances:

| Mean distance | Score |
|---|---|
| {{fact matching.closeMetres}} m or less | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m or more | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| between | in proportion |

Activities at or above {{fact matching.minMatchPercent}} percent are candidates for the same group. Under {{fact matching.partialPercent}} percent a match is called partial and carries no direction.

## Direction

Direction compares two pairings of endpoints: start to start and end to end, against start to end and end to start. It calls a pair reverse only when the second pairing is closer by at least {{fact matching.reverseMarginMetres}} metres. Otherwise it says same. Two loops are always same.

## Groups

Activities join a group by chain: if A matches B and B matches C, all three are one route, whether or not A matches C on its own. One loose link can therefore join two groups.
