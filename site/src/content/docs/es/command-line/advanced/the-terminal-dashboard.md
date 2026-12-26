---
title: El panel de terminal
description: Las doce pestañas de veloq dash, sus teclas, cada cuánto le pregunta al teléfono y la copia sellada que guarda para cuando el teléfono no está.
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---

`veloq dash` vigila la biblioteca en una terminal. Mantiene un vínculo con el teléfono y dibuja lo que este responde. Solo lee y nunca cambia nada, así que pide solo el permiso de lectura.

## Las pestañas

Una tecla abre cada pestaña, y Tab y las flechas se mueven entre ellas.

| Tecla | Pestaña | Sus propias teclas |
|---|---|---|
| `1` | Resumen | |
| `2` | Actividades | Enter abre, Espacio marca (diez como máximo), `f` deporte, `s` orden, `/` búsqueda |
| `3` | Fitness | `[` y `]` eligen 42, 90, 180 o 365 días |
| `4` | Insights | |
| `5` | Récords | `[` y `]` eligen 42, 90 o 365 días, o todo |
| `6` | Secciones | `v` alterna secciones y rutas, `s` orden, `/` búsqueda, Enter abre |
| `7` | Calendario | `[` y `]` se mueven cuatro semanas |
| `8` | Zonas | `[` y `]` eligen 7, 28, 90 o 365 días, `s` deporte |
| `9` | Curvas | `[` y `]` comparan 42, 90 o 365 días con el periodo anterior, `s` curva |
| `0` | Fuerza | `[` y `]` eligen 28, 90 o 365 días |
| `-` | Comparar | `a` eje, arriba y abajo eligen una serie, `x` borra las marcas |
| `=` | Biblioteca | |

En todas las pestañas, `j` y `k`, Re Pág, Av Pág, Inicio y Fin se mueven, `r` vuelve a leer, `c` reconecta, `m` devuelve el ratón a la terminal y `q` sale. Un clic funciona, y un clic derecho es Escape. `--no-mouse` deja el ratón a la terminal desde el principio, para poder seleccionar texto.

## Cómo se dibujan las cifras

Cada cifra se dibuja según su tipo: áreas rellenas para lo que corre sin cortes, barras para los totales, puntos con una estrella para lo mejor sobre la banda de tendencia del motor en los intentos de una sección, y líneas finas para curvas y comparaciones. El desvanecido necesita una terminal con color de 24 bits. Define `NO_COLOR` para desactivar el color.

## Preguntarle al teléfono

El panel le pregunta al teléfono por cambios cada 2 segundos más o menos, y por la sesión en vivo cada 10 segundos más o menos. <!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> El teléfono tiene que estar abierto para responder. Una lectura puede responderse desde la breve activación del teléfono, que describe la [página del vínculo](../../../connect/advanced/what-the-link-sends/).

## La copia que guarda

Lo que abre el panel se guarda sellado junto al archivo de vinculación, en `pairing.json.copy`, hasta {{fact dash.copyAnswers}} respuestas, y se dibuja mientras el teléfono no está. Pasado ese número, se descartan las respuestas leídas hace más tiempo.

La clave del sello se deduce del archivo de vinculación que está a su lado. Protege una copia de la carpeta hecha sin el archivo de vinculación, y no protege un ordenador que otra persona usa como si fuera tú. `--no-copy` no guarda nada y borra la copia que haya.
