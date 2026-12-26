---
title: Arquivos que o Veloq lê e escreve
description: A estrutura de uma exportação da biblioteca, como o Veloq distingue um arquivo de outro, o que uma exportação GPX ou FIT contém e quais arquivos de backup uma restauração aceita.
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---
Esta página é uma referência. Ela lista o que cada arquivo que o Veloq cria contém, para você ou um script abrir um sem o app. Como os arquivos selados são criptografados está em [Como os backups são selados](../how-backups-are-sealed/).

## Uma exportação da biblioteca

Você cria uma em **{{label backup.title}}**, em **{{label backup.sectionExport}}**, com **{{label backup.exportBackup}}**. Ela pede uma de duas formas:

- **{{label backup.exportEncrypted}}**, a forma para guardar: os mesmos objetos selados que um destino de backup guarda, num só zip. Abre no Veloq em outro celular, ou com a chave de recuperação num computador.
- **{{label backup.exportDecrypted}}**: arquivos abertos. Quem tiver o zip pode ler o seu treino.

As atividades não são cortadas pelo ajuste de casa em nenhuma das formas, e o `library.json` de uma exportação descriptografada diz isso quando o ajuste está ligado. Toda atividade que a biblioteca guarda está listada, inclusive as que vieram do Health Connect ou do Apple Health, a menos que a exportação tenha sido limitada por data ou esporte.

### Descriptografada

```text
library.json                       the index: format, schema version, options and the activities
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the activity's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for an activity that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same activity, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

O índice é a última entrada escrita, então ele lista o que o arquivo contém. Uma atividade sem amostras não tem arquivo FIT. As tabelas derivadas, de identidade ou de dispositivo ficam de fora, então a chave privada de um computador vinculado nunca está no arquivo. Qual tabela vai para onde é lido da própria declaração de tabelas do motor e não está listado aqui.

### Criptografada

Um zip de entradas armazenadas, não comprimidas. Ele contém o registro selado, um arquivo selado para cada mês de atividades, a lista selada de meses e os arquivos de bem-estar e de atividades. Não tem `library.json`, nada nele é legível, e é preciso a chave de recuperação para criá-lo.

### Como o Veloq distingue uma da outra

O Veloq lê a listagem do zip e nunca o nome:

| A listagem contém | É |
|---|---|
| `library.json` | Uma exportação de biblioteca descriptografada |
| Uma entrada terminada em `.sealed` | Uma exportação de biblioteca criptografada |
| Exatamente uma entrada, `record.json` | Um backup de registro |
| Um único arquivo começando com `VQSEALED` que não é um zip | Um registro selado |
| Qualquer outra coisa | Gravações, lidas pela importação de arquivos |

Uma atividade é guardada sob a chave com que foi exportada, então importar o mesmo arquivo duas vezes não guarda nada na segunda vez. Um arquivo com linhas que ninguém declarou não escreve nada: só as tabelas que o motor nomeia são lidas de volta.

## Uma atividade, rota ou seção

Cada página tem uma exportação. Uma atividade dá GPX e FIT, uma rota ou seção dá GPX e um percurso FIT. Uma sessão de força dá também JSON e CSV.

- **GPX** é GPX 1.1. Latitude e longitude levam seis casas decimais e a altitude é escrita onde existe. Os pontos não têm horário próprio. O início da atividade está nos metadados do arquivo, e a hora da exportação está na descrição.
- **FIT** de uma atividade é o arquivo original quando o Veloq guarda um que passou na verificação e o corte de casa não cortou o trajeto, com as mensagens que descrevem você ou o seu relógio removidas: perfil do usuário, zonas e ajustes. Números de série e de sensores ficam em branco. Os registros, voltas, sessões e campos de desenvolvedor ficam como foram escritos. Caso contrário, ele é reconstruído a partir das linhas guardadas. O próprio original guardado, com todas as mensagens, está nas exportações da biblioteca descriptografada e criptografada.

Um original guardado não contém as edições que você faz no Veloq, como um nome novo ou outro esporte. A linha FIT na folha de exportação diz qual arquivo você vai receber, antes de compartilhar.
- Um **percurso FIT** de uma rota ou seção contém a linha, com um ponto de Start e um de Finish.

No iPhone o arquivo vai para a folha de compartilhamento. No Android você escolhe Compartilhar ou Salvar no dispositivo.

## Arquivos de backup que uma restauração aceita

| Extensão | O que é | Distinguido pelos primeiros bytes |
|---|---|---|
| `.sealed` | Um registro selado, o backup atual | As letras `VQSEALED` |
| `.zip` | Um backup de registro simples da versão anterior, ainda lido | Um cabeçalho zip |
| `.veloq` | O backup mais antigo, um arquivo JSON de ajustes | Um `{` |
| `.veloqdb` | Uma cópia do banco de dados, convertida na restauração | O cabeçalho do SQLite |

Um único arquivo restaurado sozinho traz nomes, seções e ajustes. As atividades vêm dos arquivos ao lado dele, então configure o destino de onde ele veio em **{{label backup.sectionDestinations}}** e restaure por **{{label backup.history}}** para tê-las de volta.

Um arquivo `.veloqdb` é uma cópia do banco de dados, e as atividades dele não entram na restauração. Com o intervals.icu conectado, elas são baixadas de novo de lá, então guarde o arquivo até que elas voltem. Sem o intervals.icu, elas não são trazidas de jeito nenhum, e a restauração avisa isso.

## Arquivos em massa por um vínculo

O motor também pode escrever um zip com um arquivo GPX por atividade, um zip com um arquivo FIT por atividade e um CSV com uma linha por atividade. A folha de exportação do app oferece as duas formas acima e nenhuma destas. Os zips de GPX e FIT aplicam o corte de casa como uma exportação individual.
