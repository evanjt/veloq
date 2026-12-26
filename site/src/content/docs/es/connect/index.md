---
title: Connect
description: Un navegador o una terminal en tu computadora que lee y edita la biblioteca de tu teléfono, y el detalle que hay debajo.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect deja que una computadora mire tu biblioteca y la cambie, mientras la biblioteca se queda en tu teléfono. No hay cuenta ni copia en un servidor de Veloq: la página, el comando `veloq` y el paquete de Python le piden cada uno a tu teléfono, por un solo canal cifrado entre los dos dispositivos.

La página está en veloq.fit/connect, y la vinculas escaneando un código con tu teléfono.

## Empieza aquí

- [Vincular una computadora](linking-a-computer/): escanea un código, elige qué puede hacer la computadora y quita el vínculo cuando quieras.
- [Un recorrido por Connect](a-tour-of-connect/): las páginas, qué añade una pantalla ancha y qué se queda en el teléfono.
- [Importar y exportar en una computadora](import-and-export-on-a-computer/): suelta una carpeta de actividades, o saca la biblioteca.
- [Cuando el vínculo no se forma](when-the-link-does-not-form/): qué significa cada mensaje.

## El detalle

Qué calculan las páginas de análisis, cómo prueba ajustes el laboratorio de detección, qué cruza el vínculo, cómo ejecutar tu propio relé y las teclas.


- [Las páginas de análisis](advanced/the-analysis-pages/)
- [El laboratorio de detección](advanced/the-detection-lab/)
- [Qué envía el vínculo](advanced/what-the-link-sends/)
- [Ejecutar tu propio relé](advanced/running-your-own-relay/)
- [Atajos de teclado](advanced/keyboard-shortcuts/)
