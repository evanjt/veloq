---
title: Importar e exportar num computador
description: Solte uma pasta de atividades antigas na página, ou leve a biblioteca inteira embora, com o celular fazendo o trabalho e você confirmando.
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

A página consegue colocar arquivos na sua biblioteca e tirar a biblioteca de lá. O celular guarda e grava. A página é onde você escolhe e acompanha.

Mantenha o Veloq aberto e na frente no celular durante todo o processo, seja qual for. Uma transferência é uma gravação, e o celular recusa gravações enquanto está bloqueado ou em segundo plano.

## Importar

Abra **Biblioteca**, depois **Importar**, ou solte arquivos em qualquer lugar da página.

{{walk connect-import}}

A página aceita arquivos FIT, GPX e TCX, pastas deles e os mesmos arquivos compactados que o celular abre (ZIP, 7z, TAR, gzip, bzip2, xz e Zstandard), inclusive uma exportação de outro serviço. Numa pasta, ela procura arquivos de atividade dentro, e as listas em CSV e JSON que uma exportação guarda ao lado das atividades vão junto, para cada atividade manter o nome que a exportação deu. Uma exportação de biblioteca do Veloq é restaurada inteira, o que substitui ajustes e nomes no celular. Por isso o link precisa do direito de edição além do de importação, e a restauração aparece como uma única mudança sob o computador.

1. Solte os arquivos. Eles entram na fila, e nada é enviado ainda.
2. Aperte **Iniciar**. A página confere quais arquivos o celular já tem e envia só o resto.
3. O celular examina os arquivos e mostra o que achou: atividades novas, atividades que somam a uma que você já tem, as que já estavam lá, arquivos sem atividade dentro e arquivos que não deu para ler. Um arquivo que aparece duas vezes na soltura é contado uma vez, e a segunda cópia é contada como cópia, nunca como já existente.
4. Leia a prévia. Aperte **Importar** para guardar, ou saia e nada é guardado.
5. O resultado lista cada arquivo como guardado, guardado ao lado de uma possível duplicata, arquivo sem atividade ou falhou, com o motivo dado pelo celular. Os arquivos de monitoramento e de sono de um relógio não têm atividade dentro, então nunca são contados como falhas. **Abrir as atividades adicionadas** leva você até elas.

Se o link cair no meio, a transferência continua de onde parou. Uma importação deixada pela metade é descartada depois de um dia.

### Quando a página diz que não consegue importar

Um navegador vinculado sem o direito de importar mostra **{{label connectPage.import.noRightTitle}}**, e soltar arquivos não faz nada.

{{walk connect-import-no-right}}

Os direitos são dados no celular quando o navegador é vinculado, então vincule de novo e permita importações. Veja [vincular um computador](../linking-a-computer/).

### O que não entra por aqui

Um backup selado do Veloq restaura uma biblioteca inteira, então ele é aberto no celular, em Backup e restauração, nunca aqui. Uma sessão de força entra por conta própria, como treino salvo ou como sessão concluída.

## Exportar

Abra **Biblioteca**, depois **Exportar**.

{{walk connect-export}}

Escolha um formato:

| Formato | O que ele contém |
|---|---|
| **{{label connectPage.export.encrypted}}** | Os mesmos objetos selados de um backup. Precisa da sua chave de recuperação para abrir. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tabelas e uma pasta para cada atividade com os dados dela, o arquivo FIT e o original. |
| **{{label connectPage.export.gpx}}** | Um arquivo GPX para cada atividade que tem trajeto. |
| **{{label connectPage.export.fit}}** | Um arquivo FIT para cada atividade que tem amostras de dados. |
| **{{label connectPage.export.table}}** | Uma linha para cada atividade, em CSV. |

Escolha um período e esportes, ou chegue por uma seleção em Atividades para exportar só essas. A página mostra o tamanho estimado. Aperte **{{label connectPage.export.build}}** e escolha onde salvar.

Os arquivos GPX e FIT deixam de fora o trecho de cada trajeto perto de casa, conforme o ajuste no celular. O arquivo aberto não faz isso: ele contém seus trajetos sem corte e a localização da sua casa, então mantenha esse arquivo privado. O [tópico de backup](../../backup-and-privacy/leaving-home-out/) explica como definir o raio.

### Limites que valem conhecer

Uma exportação tem no máximo {{fact import.exportMaxGiB}} GiB. Uma biblioteca maior é montada e depois recusada, então exporte por período e junte as partes você mesmo. O celular faz uma exportação por vez para cada dispositivo vinculado, e recusa quando o próprio armazenamento está quase cheio.

Onde o navegador consegue salvar direto no disco, o arquivo vai sendo gravado aos poucos. Em outros, ele fica primeiro na memória, onde uma biblioteca grande pode não caber.
