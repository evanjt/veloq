---
title: Estilos de mapa e cobertura de satélite
description: O que Claro, Escuro, Satélite e Smart desenham, e por que a imagem é nítida em alguns países e em outros não.
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

Em {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** escolhe o que o mapa desenha: o mapa claro, o mapa escuro, imagem de satélite ou **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** deixa um tipo de atividade usar um estilo diferente, ou um ajuste de 3D diferente, do resto.

{{walk settings-maps}}

## O que cada estilo desenha

Claro e Escuro são o mapa vetorial: ruas, água e rótulos desenhados no celular a partir de tiles. {{label settings.satellite}} é fotografia aérea. **{{label settings.smartSatellite}}** é os dois: imagem onde ela é nítida, mapa vetorial onde não é.

## Por que a imagem é nítida em alguns lugares

Nenhum provedor tem fotografia nítida do mundo inteiro. O Veloq pergunta a vários.

- **Provedores regionais** são levantamentos aéreos nacionais ou estaduais, como o swisstopo para a Suíça, o IGN para a França, o NAIP para os Estados Unidos e os levantamentos de vários estados alemães e de outros países. Cada um responde só pelo terreno dentro das suas próprias caixas e zooms, e o app os lista numa ordem que diz qual desenha por cima quando dois se sobrepõem.
- **A camada global** é a imagem Sentinel-2 sem nuvens. Ela responde em qualquer lugar e perde detalhe além do zoom de tile 14, então de perto vira um borrão.

Um tile é pedido ao provedor regional que cobre aquele terreno. A área de um provedor é um retângulo sobre um país que não é um retângulo, então perto de uma fronteira ele pode responder com uma imagem que guarda para "sem imagem aqui". O Veloq conhece essas imagens, trata uma delas como se não houvesse tile e pergunta ao próximo provedor.

## O que o Smart faz

{{diagram map-picks-satellite}}

Smart é "imagem só quando ela é nítida". A imagem é desenhada quando o celular está online e um provedor regional cobre o terreno que o mapa mostra. Em qualquer outro lugar, o mapa reserva é desenhado, e o ajuste **{{label settings.smartFallback}}** diz qual: **{{label settings.smartFallbackTheme}}** segue o tema claro ou escuro do app, ou você pode fixar em {{label settings.light}} ou {{label settings.dark}}. Esse ajuste só aparece enquanto alguma escolha for Smart.

A nitidez é perguntada para o terreno que o mapa mostra. O mapa de uma atividade pergunta pelo trajeto dela. O mapa de tudo pergunta uma vez, pelo terreno em que abre, e guarda a resposta, então o estilo não muda debaixo dos seus dedos enquanto você arrasta.

## Satélite offline

A imagem nunca fica guardada no celular. Offline não há nada para desenhar, então um mapa em Satélite desenha o mapa vetorial do tema no lugar. A sua escolha não muda, e a imagem volta quando a conexão voltar. O mapa vetorial fica guardado, por isso é ele que entra no lugar. Veja [Mapas offline](../offline-maps/).

## Créditos

Toda fonte pede crédito. O mapa mostra um crédito curto da fonte que está desenhando, e a tela de licenças tem cada crédito e licença por completo.
