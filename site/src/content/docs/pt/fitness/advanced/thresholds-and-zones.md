---
title: Limiares e zonas
description: Contra qual FTP, frequência cardíaca e ritmo o Veloq avalia uma atividade, de onde vem cada um e onde ficam os limites das zonas.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

O Veloq avalia uma atividade contra limiares: o seu FTP para potência, a sua frequência cardíaca de limiar e a máxima para frequência cardíaca, o seu ritmo de limiar para ritmo. Esta página diz qual valor ele usa e como as zonas são cortadas a partir dele.

Os valores vêm das suas fontes. Você os vê em {{label settings.groupCollects}}, nas Configurações, em **{{label thresholds.title}}**. A tela é somente leitura. Para mudar um valor, mude na fonte dele.

{{walk settings-thresholds}}

## Qual valor é usado

O valor é lido para o dia da atividade, não para hoje. Para uma atividade e um valor, o Veloq pega o primeiro desta lista que tiver um:

1. As fontes da biblioteca, em ordem. A ordem padrão é intervals.icu, Garmin, arquivos importados, o celular, Health Connect e Apple Health. Se você definiu uma ordem de conectores de bem-estar, [ela vem primeiro](../../../sources/advanced/which-figure-wins/).
2. O dia de bem-estar mais recente, para frequência cardíaca de repouso e peso.

O intervals.icu data o seu FTP, a sua frequência cardíaca de limiar e a sua frequência cardíaca máxima pelas atividades que ele pontuou. Para um dia entre duas delas, ele dá o valor da mais nova que seja desse dia ou anterior. Da mais recente em diante, ele dá as suas configurações de esporte. Para um dia antes da primeira, responde primeiro o valor que outra fonte deu até aquele dia. Assim, uma atividade antiga do Garmin ou de um arquivo é avaliada contra o FTP da época em que foi feita, não o de hoje.

Quando nenhuma delas tem um valor, ele fica em branco. O Veloq não estima um limiar a partir das suas atividades, então um valor que nenhuma fonte dá nunca é preenchido.

As zonas de frequência cardíaca de uma atividade sem máxima de nenhuma fonte assumem {{fact thresholds.assumedMaxHr}} bpm, e o cartão avisa que fez isso.

### Onde cada valor aparece

Cada linha da tela mostra o valor e a fonte que respondeu. Quando mais de uma fonte dá um valor, as outras aparecem listadas ao lado da primeira. Um valor que nenhuma fonte dá não mostra nada.

## As zonas

Os limites das zonas vêm das configurações de esporte no intervals.icu e, onde não há nenhuma, destes padrões.

| Zonas                | Limites superiores                  | Como parte de        |
| -------------------- | ----------------------------------- | -------------------- |
| Potência             | {{fact zones.power}}, depois aberta | FTP                  |
| Frequência cardíaca  | {{fact zones.heartRate}}            | Frequência cardíaca máxima |
| Ritmo                | {{fact zones.pace}}, depois aberta  | Velocidade de limiar |
