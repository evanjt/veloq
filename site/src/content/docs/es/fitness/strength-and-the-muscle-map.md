---
title: Fuerza y el mapa muscular
description: Qué muestra la pestaña Fuerza, cómo leer el mapa muscular, el equilibrio y la progresión, y cómo corregir una serie que el reloj registró mal.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Dentro de **{{label insights.title}}**, la pestaña **{{label insights.strength}}** convierte tus series en una imagen de adónde va el trabajo. Aparece cuando tu biblioteca tiene sesiones de fuerza.

{{walk insights-strength}}

Elige un periodo, de una semana a seis meses. Las series vienen del archivo de una actividad de fuerza (de un reloj, por ejemplo), o de una sesión que grabaste en Veloq. Solo cuentan las series de trabajo. Los descansos, los calentamientos y las vueltas a la calma no.

## El mapa muscular

Un cuerpo, de frente y de espalda, sombreado según cuánto trabajó cada uno de 15 grupos musculares. Cuanto más oscuro el tono, más trabajo. Los tonos son relativos a tu músculo más trabajado del periodo, así que el mapa muestra adónde fue el trabajo, no si fue suficiente.

Toca un músculo, o mantén y arrastra por el mapa, para leerlo y ver qué ejercicios lo trabajan.

Los músculos que trabaja un ejercicio salen de una tabla propia de Veloq por tipo de ejercicio. Una sentadilla trasera cuenta como ejercicio de cuádriceps, por ejemplo. Es una guía, no una exploración médica. El cuerpo dibujado sigue el sexo de tu perfil.

## Series ponderadas

Una serie cuenta completa para el músculo principal que trabaja, y a la mitad para cada músculo auxiliar. Un press de banca es una serie de pecho y media serie para los tríceps y los hombros. Las repeticiones y el volumen se reducen a la mitad de la misma forma, así que un levantamiento nunca cuenta dos veces.

## Equilibrio

**{{label insights.strengthBalance.volumeSplit}}** enfrenta un lado de un par con el otro: cuádriceps contra isquiotibiales, pecho contra espalda alta, bíceps contra tríceps. Te dice cuán desigual es el volumen: parecido, para vigilar, bastante desviado o **{{label insights.strengthBalance.oneSided}}**. Nunca dice que un lado sea mejor. Si un par casi no tiene series entre los dos lados, se deja fuera en lugar de juzgarlo con ruido.

## Progresión

Sea cual sea el periodo que elegiste, la progresión mira las últimas cuatro semanas. Compara el promedio de las dos semanas más recientes con el de las dos anteriores. Un cambio del 15 por ciento o más se muestra como subida o bajada.

## Un ejercicio

Toca un ejercicio para ver tu mejor serie, tu máximo de una repetición estimado, tu mejor volumen, el máximo de una repetición a lo largo del tiempo y cada sesión. El máximo de una repetición es una estimación a partir de series de una a diez repeticiones, así que una serie de veinte no lo alimenta.

## Cuando el reloj se equivocó

Abre la actividad y luego **{{label activityDetail.tabs.exercises}}**. Selecciona las series con el nombre equivocado, toca **{{label strength.changeExercise}}** y elige el correcto. **{{label strength.revertCorrection}}** lo deja como estaba.

En un levantamiento que grabaste en Veloq con un reloj grabando a la vez, una serie cuyas repeticiones o peso no coinciden con el archivo del reloj muestra debajo las cifras del reloj. Tócalas para quedarte con ellas. Hasta entonces, la serie conserva lo que anotaste.

## Equipo

Si grabas sesiones de fuerza en Veloq, **{{label strength.equipment.title}}** (en Grabación, luego Ajustes de fuerza) recoge tus barras, discos y pesos fijos. Al grabar, Veloq te dice entonces qué poner a cada lado de la barra.

## El detalle

[Cifras de fuerza](../advanced/strength-figures/) tiene las cuentas, y las tarjetas de Insights están en [La pestaña Insights](../insights/).
