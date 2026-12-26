---
title: Pantalla, unidades e idioma
description: Claro y oscuro, métrico e imperial, cómo se muestra la forma, tu deporte principal y los idiomas que habla Veloq.
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** es la primera fila bajo Apariencia en Ajustes.

{{walk settings-display}}

## Tema

**System**, **Light** o **Dark**. System sigue al teléfono.

## Unidades

**{{label settings.units}}**: Auto, Metric o Imperial. Auto sigue el ajuste de unidades de intervals.icu cuando tienes uno. Si no, sigue al teléfono, y donde el teléfono no lo dice, la región: Estados Unidos, Liberia y Myanmar son imperiales.

## Forma

**{{label settings.formDisplay}}** elige cómo se escribe la forma: Auto, como número absoluto o como porcentaje. La forma viene de intervals.icu, así que la fila aparece solo cuando una fuente conectada trae forma física. Una biblioteca sin ninguna no la muestra.

## Deporte principal

**{{label settings.primarySport}}**: ciclismo, carrera o natación. El deporte que Veloq trata como el tuyo.

## Idioma

**{{label settings.language}}** lista danés, alemán (Alemania y Suiza), inglés (Australia, Reino Unido y Estados Unidos), español (España y Latinoamérica), francés, italiano, japonés, neerlandés, polaco, portugués (Portugal y Brasil) y chino simplificado, y **System**, que sigue al teléfono. Son diecisiete en total, contando cada versión regional. El inglés australiano y el alemán suizo están escritos con una voz local a propósito.

## Leerlo a tu manera

El texto sigue el tamaño que fijaste en el teléfono. Las cuadrículas de números, las etiquetas de los gráficos y la barra de pestañas dejan de crecer en 1,3 veces para seguir legibles y en su sitio. Pasado eso, las cuadrículas pierden una columna, y desde el doble de tamaño pasan a una sola. Los botones miden al menos 44 puntos en un iPhone y 48 en Android. Se respeta Reducir movimiento, mapas incluidos. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Los gráficos dicen sus puntos en voz alta a un lector de pantalla, y **Show data** muestra cualquier gráfico como tabla. Los puntos agrupados del mapa se anuncian con su conteo.

En una tableta o un teléfono desplegado, las páginas de mapa ponen la hoja junto al mapa, y en iOS esas ventanas giran con el dispositivo. Los teléfonos se quedan en vertical, salvo un gráfico a pantalla completa.
