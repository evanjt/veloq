---
title: Rotas e seções em cinco minutos
description: O que são rotas e seções, onde elas ficam no app e as duas coisas que vale fazer primeiro.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Abra **{{label settings.routesAndSections}}** nos Ajustes para ver o que o Veloq encontrou. Tudo nesta página vem de atividades que você já sincronizou.

{{walk settings-routes-and-sections}}

## Rotas

Uma rota é um grupo de atividades que seguiram o mesmo caminho. Duas atividades entram na mesma rota quando se sobrepõem em pelo menos {{fact matching.minMatchPercent}} por cento, têm até {{fact matching.lengthDifferencePercent}} por cento de diferença de comprimento e têm, cada uma, pelo menos {{fact matching.minRouteMetres}} metros. O sentido não importa. O circuito de domingo feito no sentido horário e no contrário é uma rota só.

O botão **{{label narrow.climb}}** filtra a lista por subida, uma medida de cada vez. **{{label narrow.climbTotal}}** mantém as rotas cuja atividade representativa subiu dentro da faixa, em metros, ou em pés nas unidades imperiais. **{{label narrow.climbPerKm}}** mantém as rotas cuja subida dividida pelo comprimento dessa atividade cai dentro da faixa, em metros por quilômetro, ou pés por milha nas unidades imperiais. Uma atividade com menos de um quilômetro não tem valor por quilômetro, então a rota dela fica de fora enquanto essa faixa estiver definida. Uma rota sem subida fica de fora sempre que há uma faixa de subida definida. Escolher a outra medida limpa a faixa que você tinha definido.

Toque em **{{label routes.filters}}** para abrir o painel de filtros. Os botões **Dentro de**, de cinco a cinquenta quilômetros, mantêm as rotas dentro da distância que você escolher a partir de onde você está. Eles precisam da sua localização, e até você permitir o painel pede isso. **{{label narrow.usualTime}}** mantém as rotas que você costuma pedalar numa faixa de tempo. **{{label narrow.months}}** mantém as rotas que você pedala nos meses escolhidos, em qualquer combinação dos doze. **{{label narrow.length}}** mantém as rotas numa faixa de comprimento. Subida, comprimento, tempo habitual e meses abrem um de cada vez.

Com o painel fechado, cada filtro definido aparece como uma etiqueta acima da lista. Toque no x de uma etiqueta para remover só aquele filtro. **{{label narrow.clearAll}}** remove todos quando há dois ou mais definidos.

{{walk insights-routes}}

## Seções

Uma seção é um pedaço de estrada que várias das suas atividades compartilham. O Veloq precisa de várias passagens por um trecho antes de chamá-lo de seção. Quanto mais curto o trecho, mais passagens ele pede, de {{fact sections.visitTiers.visits4}} para um trecho longo até {{fact sections.visitTiers.visits1}} para um curto, e uma biblioteca com mais de {{fact sections.visitTiers.libraryOver}} atividades pede {{fact sections.visitTiers.libraryExtra}} a mais. A tabela está em [como as seções são encontradas](../advanced/how-sections-are-found/).

Cada seção guarda um trajeto real: a linha que uma das suas próprias atividades percorreu. Nunca é uma média de várias atividades.

O botão **{{label narrow.climb}}** filtra a lista por subida, uma medida de cada vez. **{{label narrow.climbTotal}}** usa o valor que cada linha mostra: a subida de uma seção que sobe, a descida de uma que desce e o maior dos dois para uma que não faz nem um nem outro. É em metros, ou pés nas unidades imperiais. **{{label narrow.climbGrade}}** usa a inclinação média da seção em por cento, com sinal, então uma descida tem inclinação negativa. Uma seção sem valor para a medida escolhida fica de fora enquanto uma faixa dela estiver definida, e escolher a outra medida limpa a faixa que você tinha definido. Métrico ou imperial segue o ajuste em [exibição, unidades e idioma](../../activities-and-the-map/display-units-and-language/).

Toque em **{{label routes.filters}}** para abrir o mesmo painel de filtros da lista de rotas. Os botões **Dentro de**, de cinco a cinquenta quilômetros, mantêm as seções dentro da distância que você escolher a partir de onde você está, e precisam da sua localização. **{{label narrow.faster}}** e **{{label narrow.slower}}** mantêm as seções cujas últimas 3 passagens foram nessa direção acima da dispersão própria da seção, quando ela tem seis passagens. Só um dos dois pode ser definido. A nota embaixo diz: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** e **{{label narrow.kindDescents}}** mantêm todas as seções, só as que sobem ou só as que descem. **{{label narrow.lastDone}}** mantém as seções que você fez nos últimos 7, 30, 90 ou 365 dias. Subida, comprimento e última vez abrem um de cada vez.

Com o painel fechado, cada filtro definido aparece como uma etiqueta acima da lista. Toque no x de uma etiqueta para remover só aquele filtro. **{{label narrow.clearAll}}** remove todos quando há dois ou mais definidos.

{{walk insights-sections}}

## Duas coisas que vale fazer primeiro

1. Abra uma seção que você pedala bastante e veja os melhores esforços dela. É o jeito mais rápido de entender para que serve a página.
2. Dê a ela um nome que você reconheça. Renomear fica na página da seção.

## Quando parece errado

Uma seção longa demais, curta demais ou que engoliu um estacionamento pode ser corrigida à mão. Veja [corrigindo uma seção](../fixing-a-section/). Se o mapa inteiro parece estranho, comece pelos ajustes, e [ajuste fino](../advanced/tuning/) explica o que cada um faz.

Se você desligar a correspondência de rotas nos Ajustes, o Veloq para de agrupar atividades. O que ele já encontrou continua onde está.
