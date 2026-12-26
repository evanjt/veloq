---
title: Qual valor vence
description: O que acontece quando duas fontes têm a mesma atividade, ou o sono, o peso ou a frequência cardíaca do mesmo dia.
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Uma biblioteca guarda cada atividade uma só vez, não importa como ela chegue, a não ser que uma fonte dê nome a uma atividade só dela. Também guarda os números de cada dia uma só vez, por mais fontes que os informem. Esta página explica como o Veloq decide o que é o quê, e o que continua sendo dois.

## Uma atividade, várias fontes

Uma atividade pode chegar a você pelo intervals.icu, por uma chave Garmin, por um arquivo e por uma gravação neste celular. Antes de guardar uma atividade vinda de qualquer uma delas, o Veloq pergunta se a biblioteca já a tem.

{{diagram ride-from-several-sources}}

Duas coisas resolvem a questão além da referência que uma fonte dá à própria atividade:

- Um arquivo escrito por um dispositivo traz o número de série do dispositivo e a hora em que o arquivo foi criado. Se uma atividade guardada tem o mesmo par, as duas são a mesma atividade. É assim que o arquivo de um ciclocomputador e uma cópia dele se encontram.
- Do contrário, decidem o início e o esporte. Dois inícios contam como um só quando ficam a até {{fact rides.sameStartSeconds}} segundos um do outro. Um arquivo que não consegue dizer o esporte combina com qualquer esporte, mas a combinação com o esporte exato é tentada primeiro. Para um treino de força que este celular gravou, o tempo em que ele rodou é tentado em seguida, como a próxima seção explica.

Quando mais de uma atividade guardada serve, o Veloq não liga nada e guarda a atividade como uma linha própria.

Uma atividade que entra numa linha registra que esta fonte a tem. Se a fonte parar de servir a atividade depois, o registro é marcado como sumido e a atividade fica.

## Treinos de força, combinados pelo tempo em que rodaram

Um relógio e uma gravação no celular de uma mesma sessão de força muitas vezes começam com minutos de diferença, porque a segunda é iniciada depois da primeira. Então, quando um dos lados é um treino de força que este celular gravou, o Veloq tenta primeiro a regra do início e, quando ela não acha nenhuma linha, esta: dois treinos de força são o mesmo treino quando rodam ao mesmo tempo por pelo menos metade do mais curto.

A regra vale para sessões de força e para qualquer treino sem trajeto que caia na família da força. Não vale para sessões de resistência, já que duas sessões podem se sobrepor sem serem a mesma, então elas ficam só com a regra do início. Como na regra do início, quando mais de um treino de força guardado serve, nada é ligado.

Um par que o Veloq não encontra por você pode ser feito à mão, na página do treino. A página de [treinos de força](../../../recording/strength-workouts/) tem os passos.

## O que continua sendo dois

A Garmin e o intervals.icu dão nome a uma atividade uma só vez. Então, quando uma linha já tem uma atividade de uma delas, uma segunda atividade da mesma fonte é outra atividade e fica numa linha própria. Um arquivo, uma gravação no celular e uma sessão de saúde não dão nome a uma atividade uma só vez, então dois arquivos de uma mesma atividade dividem a linha.

O envio que o próprio celular faz de um treino de força ao intervals.icu é a cópia daquele treino, e não um segundo treino ao lado da cópia do relógio. Uma gravação no celular que você separou do seu par nunca é combinada de novo pelo Veloq, de nenhum dos lados, até você fazer o par à mão.

## Qual fonte deu qual parte

Uma atividade não é uma coisa só. A linha guarda, para cada parte, qual fonte a deu: os pontos guardados, as séries de amostras (frequência cardíaca, potência e o resto), as voltas, os números calculados, o tempo em cada zona, os números que o intervals.icu serviu e as séries do exercício. Cada parte leva a fonte que a escreveu por último. Quando a mesma fonte escreve de novo, nada muda.

Uma fonte que entra numa linha adiciona a própria referência a ela. As partes que ela dá são marcadas com essa fonte, e uma parte que ela não dá continua com a fonte que a deu.

## Um dia, várias fontes

Um dia de bem-estar pode ter números do intervals.icu, da Garmin, do Health Connect, do Apple Health e de arquivos importados. O dia mostra cada **grupo** de números vindo de uma só fonte:

| Grupo | Tentadas nesta ordem |
|---|---|
| Condicionamento, fadiga, taxa de aumento e eFTP | Só {{label sources.kind.intervals}}, em branco sem ele |
| HRV, frequência cardíaca em repouso, sono, passos, VO2 máx., peso, gordura corporal | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Dor muscular, fadiga, estresse, humor, motivação | Só {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Os arquivos importados vêm por último porque nada os atualiza. Uma exportação de conta traz seus dias antigos, a partir dos resumos e dos arquivos de sono, HRV, monitoramento e peso do próprio relógio, e qualquer fonte ao vivo ainda manda num dia que as duas têm.

A primeira fonte da lista que tem qualquer valor do grupo dá o grupo inteiro. Por isso, a duração do sono e a pontuação do sono nunca vêm de fontes diferentes, e um HRV mantém o método da linha de onde veio.

## Mudar a ordem

Com duas ou mais fontes conectadas, a página da conta lista as fontes e mostra **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

A ordem que você define vale para todo grupo que aquele conector atende. Um conector que você deixa fora da lista vem depois dos listados, na ordem padrão. Ajustar **{{label sources.wellnessOrder.useFrom}}** para um único conector vai além nos números medidos: HRV, frequência cardíaca em repouso, sono, passos, VO2 máx., peso e gordura corporal passam a vir só das linhas daquele conector, e não mostram valor num dia que ele não tem. Condicionamento, fadiga, taxa de aumento, eFTP e as notas de como você se sentiu não mudam. Os números que as outras fontes têm ficam escondidos, não apagados.

Mudar a ordem atualiza todos os dias de bem-estar, e o app avisa enquanto isso acontece.
