---
title: La demo
description: Una biblioteca de muestra para curiosear antes de iniciar sesión en nada, y cómo salir de ella.
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

¿No estás listo para dar un inicio de sesión, ni un montón de archivos? **{{label login.tryDemo}}** abre una biblioteca de actividades de muestra, con los mapas, los gráficos, las cifras de forma física y un calendario planificado ya rellenos, para que las pantallas tengan algo que enseñar.

Sus actividades son datos de muestra incluidos en la app, no de ninguna cuenta. Tienen fechas relativas a hoy, así que el feed se ve reciente cuando la abras.

## Qué es la demo y qué no es

Es una forma de ver la app. No usa ninguna cuenta y no habla con ningún proveedor. Nunca sube nada y no envía notificaciones. No se guarda nada de ella: cerrar la app la termina.

No es un espacio de pruebas para tus propios datos. Si ya tienes en el teléfono una biblioteca con actividades reales, empezar la demo te pregunta antes, porque reemplaza esa biblioteca. Di que no y nada cambia.

Mientras funciona, un letrero **{{label demo.banner}}** la marca, con un botón **{{label settings.leaveDemo}}** para cuando estés listo.

## Salir

Abre **{{label settings.account}}**, la fila de arriba en la pestaña de Ajustes. La última tarjeta de esa página es **{{label settings.leaveDemo}}**. Pregunta una vez y te lleva de vuelta a la pantalla de inicio de sesión.

{{walk settings-account-leave-demo}}

Desde ahí sirve [cualquier forma de entrar](../ways-in/). Iniciar sesión sobre la demo borra las actividades de muestra sin ruido.
