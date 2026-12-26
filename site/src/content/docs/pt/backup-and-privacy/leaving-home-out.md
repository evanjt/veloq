---
title: Deixando a sua casa de fora
description: Como manter o início e o fim das suas atividades, onde você mora, fora de um trajeto compartilhado.
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Uma atividade que começa na sua porta mostra a sua porta. Se você compartilha o trajeto ou publica o arquivo, é ali que você mora.

## Configurando

Em **{{label backup.sectionExport}}**, abra **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

O Veloq olha onde a maioria das suas atividades começa. Se um lugar se destaca, ele sugere esse lugar, e **{{label settings.exportPrivacyConfirm}}** o aceita como casa. Ou toque no mapa para colocar a casa onde ela fica. Depois escolha um raio. O Veloq diz quantas das suas atividades isso encurta antes de você contar com ele.

{{walk backup-export-home}}

Com **{{label settings.exportPrivacyTitle}}** ligado, os arquivos GPX e FIT deixam de fora toda parte de um trajeto que fique dentro de um círculo em volta da casa, em qualquer ponto da atividade. Esse círculo não está centrado na sua porta: ele é deslocado entre um terço e metade do raio e alargado na mesma medida, então o raio que você escolheu fica sempre dentro dele e arquivos compartilhados ao longo do tempo não revelam onde é a casa. O deslocamento é fixado por um segredo guardado no dispositivo e muda quando você muda a casa. O mapa mostra esse círculo, e a contagem de atividades encurtadas é feita sobre ele, incluindo atividades que passam pela casa no meio do caminho. Só a cópia exportada é encurtada. Nada na sua biblioteca muda, e suas seções e tempos são medidos nos trajetos completos.

## Deixando de fora o início e o fim sem uma casa

Na primeira vez que você compartilha uma atividade, o Veloq pergunta se deve deixar o início e o fim de fora. Se você aceitar, cada arquivo deixa de fora os primeiros e os últimos 250 m do trajeto e nenhuma casa é definida. **{{label settings.exportPrivacyRowTitle}}** passa a dizer que o início e o fim ficam de fora, e **{{label settings.exportPrivacyTitle}}** fica ligado. Desligue para compartilhar arquivos inteiros, sem precisar de casa. Definir uma casa depois faz o corte ser em volta dela. Se você ainda não escolheu, cada arquivo de atividade deixa de fora o início e o fim até você escolher, e a tela avisa. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## O que isso cobre

- Arquivos GPX e FIT, seja ao compartilhar uma atividade ou ao exportar várias.
- Os mesmos arquivos feitos pela página do Connect, que diz na página de Exportação se há um corte definido.

## O que isso não cobre

- A exportação criptografada e a descriptografada são cópias inteiras. Elas guardam a localização da sua casa e seus trajetos completos, porque servem para levar ou guardar a sua biblioteca, não para compartilhar.
- Um backup. Ele nunca guarda as coordenadas da sua casa. Guarda só um aviso de que você escolheu uma, e depois de uma restauração o Veloq pede que você a defina de novo.

## Quando uma atividade é curta demais para compartilhar

Se o corte deixa pouco demais do trajeto, o Veloq avisa que não sobrou nada para exportar em vez de gravar um arquivo.
