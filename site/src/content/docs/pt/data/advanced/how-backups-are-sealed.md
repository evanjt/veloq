---
title: Como os backups são selados
description: O que é um arquivo de backup selado, quais chaves o abrem, quando uma cópia é gravada e por quanto tempo cada destino guarda as antigas.
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

Um backup é selado antes de sair do celular. Esta página diz o que isso significa, para você poder avaliar, e o que o Veloq faz com as cópias.

Você liga os backups, escolhe para onde vão e guarda a chave de recuperação em **{{label backup.title}}**, que fica nas Configurações, em {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Duas chaves, uma chave de dados

Cada backup é criptografado com uma **chave de dados** aleatória, criada uma vez para a sua biblioteca. A chave de dados nunca é guardada às claras. Ela fica embrulhada, ou seja, criptografada sob outra chave, e um backup pode ter dois embrulhos:

| Embrulho | Aberto por | Feito com |
|---|---|---|
| Recuperação | A chave de recuperação que você digitou ou colou | Argon2id, depois AES-256-GCM |
| Plataforma | Uma chave aleatória que a conta do seu celular guarda para você | HKDF-SHA256, depois AES-256-GCM |

A chave da plataforma fica no Chaveiro do iCloud num iPhone, e no Block Store do Google no Android, onde o backup com criptografia de ponta a ponta está disponível. Ela existe para que a restauração num celular novo, com o mesmo login, não precise de digitação. O Veloq tenta com ela primeiro, em silêncio, e pede a chave de recuperação quando ela não abre o arquivo. Ela não serve num computador. Lá só a chave de recuperação funciona.

Trocar a chave de recuperação cria uma chave de dados totalmente nova, então a chave de recuperação antiga não abre nada selado a partir daí. Tudo é criptografado de novo sob a chave nova e enviado de novo a cada destino. Um arquivo feito sob a chave antiga ainda precisa da chave antiga.

### A chave de recuperação

São 16 bytes aleatórios, mostrados como 26 letras e dígitos (de A a Z e de 2 a 7) em grupos de quatro, com um último grupo de dois. Ao digitá-la de volta, espaços, hifens e maiúsculas ou minúsculas são ignorados. Ela é mostrada depois que o próprio bloqueio do celular confirma que é você, com Face ID, Touch ID, impressão digital ou o PIN do celular, quando ele tem bloqueio, e **{{label backup.recoveryKeyChange}}** cria uma nova.

Nenhum backup é gravado ou enviado até a chave ser salva, então um backup nunca é selado sob uma chave que você não conseguiria recuperar. Um celular com o backup automático ligado e sem chave salva mostra **{{label backup.pausedForKey}}** até você salvá-la.

| Você tem | Resultado |
|---|---|
| A chave de recuperação e um backup | Restaura em qualquer celular, ou abre num computador |
| Um celular antigo que ainda funciona | Troque a chave de recuperação nele e faça o backup de novo |
| Nenhuma chave de recuperação | Não abre pelo embrulho de recuperação. Ninguém guarda uma cópia reserva |

Se uma restauração sem a chave de recuperação abre pela chave da plataforma, isso não foi testado em aparelhos para esta página, e não é prometido aqui.

## O arquivo

Um arquivo selado é organizado assim:

| Parte | Tamanho | Contém |
|---|---|---|
| Magic | 8 bytes | As letras `VQSEALED` |
| Versão do formato | 2 bytes | 1 |
| Tamanho do cabeçalho | 4 bytes | Little-endian, até 64 KiB |
| Cabeçalho | o que ele disser | JSON: o tipo, os ajustes de derivação da chave, a cifra, o id da chave, os embrulhos e o nonce e a codificação do conteúdo |
| Corpo | o resto | O conteúdo, criptografado com AES-256-GCM |

O cabeçalho inteiro é autenticado junto com o corpo, então mudar qualquer campo dele faz o arquivo falhar antes de um único byte ser lido. A derivação da chave pede {{fact seal.memoryMiB}} MiB de memória, {{fact seal.passes}} passadas e {{fact seal.lanes}} de paralelismo. Um leitor recusa um cabeçalho que peça mais de {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} passadas ou {{fact seal.mostLanes}} de paralelismo, já que o cabeçalho é lido antes de qualquer coisa nele ser verificada. [Arquivos que o Veloq lê e grava](../file-formats/) traz o layout byte a byte do que o corpo contém.

### Cinco tipos de arquivo

| Tipo | Contém | Leva os embrulhos |
|---|---|---|
| Registro | Seus nomes, seções e configurações | Sim |
| Mês de atividades | Um mês do calendário de atividades | Não |
| Lista de meses | Quais meses um destino guarda | Não |
| Bem-estar | Linhas de sono, frequência cardíaca de repouso, VFC e peso, e o seu nome, sexo e data de nascimento | Não |
| Atividade | Sessões de força que você gravou | Não |

Só o registro leva os embrulhos. Os outros quatro são criptografados com a mesma chave de dados e a identificam pelo id, então um destino guarda uma cópia dos embrulhos, e não uma por arquivo. A consequência é que o registro precisa estar junto das atividades: um mês de atividades sozinho não pode ser aberto.

Os nomes seguem o mesmo padrão. O registro é `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. Os outros levam o id da chave, escrito em letras minúsculas e dígitos: `veloq-pack-<key id>-YYYY-MM.sealed` para um mês, `veloq-packs-<key id>.manifest.sealed` para a lista, `veloq-wellness-<key id>.sealed` e `veloq-activity-<key id>.sealed`.

## O que um backup contém

Você escolhe três escopos em **{{label backup.sectionDestinations}}**, em **{{label backup.sectionWhat}}**:

| Escopo | Contém | No Android | No iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Nomes e edições de seções, configurações | Sempre | Sempre |
| {{label backup.scopeActivity}} | Arquivos de atividade, fluxos e os números calculados a partir deles | Ligado | Desligado, exceto onde o celular já enviava atividades |
| {{label backup.scopeWellness}} | Sono, frequência cardíaca de repouso, VFC, peso | Ligado | Desligado |

Esses são os padrões antes de você escolher. Nunca entram em nenhum backup: credenciais e chaves, as escolhas da Garmin, a autorização de envio, até onde cada fonte de saúde foi lida, o estado do What's New e do cartão de apoio, a hora da última sincronização e as coordenadas da sua casa de exportação. O backup diz apenas que uma casa foi definida e o seu raio, então depois de uma restauração você define a casa de novo.

## Quando uma cópia é gravada

- Depois de uma sincronização e quando o app vai para segundo plano, no máximo uma vez a cada 24 horas.
- Ao abrir o app, quando o backup automático está ligado e a última cópia tem mais de 7 dias, ou quando ainda falta enviar uma cópia.
- Ao reconectar, só para enviar uma cópia que ainda está pendente.
- Quando você liga **{{label backup.autoBackup}}**, na hora.

Não existe agenda noturna: o app precisa ter sido aberto. Cada cópia do registro é então lida de volta do destino e comparada por tamanho e SHA-256 com o que foi enviado, e uma cópia diferente não conta como backup e é enviada de novo. Um mês de atividades é enviado com uma verificação própria. Um destino que falhou é tentado de novo sozinho.

## Para onde as cópias vão

Toda execução também grava o registro no próprio celular, no lugar do anterior. O backup do aparelho do iPhone leva esse arquivo, então um celular configurado a partir dele o encontra. O backup do próprio Android está desligado para o Veloq e não leva nada.

| Destino | Contém | Cópias antigas |
|---|---|---|
| Uma pasta | Todos os escopos escolhidos, exceto numa pasta dentro do iCloud Drive, que recebe só nomes, seções e configurações | Mantidas |
| Google Drive (Android) | Todos os escopos escolhidos, numa pasta oculta que só o Veloq abre | Podadas |
| iCloud Drive (iPhone) | Só nomes, seções e configurações | Podadas |
| WebDAV, como o Nextcloud | Todos os escopos escolhidos, numa pasta chamada Veloq | Mantidas |

O iCloud Drive recebe só nomes, seções e configurações. Ligar dados de atividade ou bem-estar num iPhone interrompe os backups no iCloud, depois de um aviso.

Um endereço WebDAV pode começar com `http://` em qualquer host. O app primeiro pergunta ao servidor se ele responde por `https://` e troca para esse endereço quando responde. Quando ele só responde por `http://`, o app avisa que a senha viaja sem criptografia. Os backups novos são criptografados antes de sair do celular de qualquer forma.

### O que a poda mantém

O Google Drive e o iCloud Drive são armazenamento que você não consegue navegar no app, então um backup por dia os faria crescer sem fim. Depois de cada execução eles mantêm estas cópias e apagam o resto:

- as {{fact backup.keepNewest}} cópias mais novas.
- a cópia mais nova de cada uma das {{fact backup.keepWeeks}} semanas mais recentes que tenham uma, com semanas começando na segunda-feira.
- a cópia mais nova de cada um dos {{fact backup.keepMonths}} meses mais recentes que tenham uma.

Ele conta semanas e meses que têm uma cópia, e não semanas do calendário, então uma lacuna longa não custa as cópias dos dois lados dela. A cópia recém-gravada nunca é apagada, e uma execução cuja própria cópia não está na listagem não apaga nada. Pastas e WebDAV crescem até você arrumá-los.

### Cópias simples mais antigas

A versão anterior gravava zips sem criptografia. O Veloq não os apaga por você, porque nada no celular prova quais zips foram gravados por ele. Eles ficam no destino, legíveis por qualquer pessoa com acesso àquele lugar, até você apagá-los. Abra o histórico de backups, escolha uma cópia simples e apague. Onde o histórico não oferece apagar, remova o arquivo no app do próprio destino. Zips simples ainda são lidos: uma restauração aceita `.sealed`, `.zip`, o antigo arquivo de configurações `.veloq` e a antiga cópia do banco `.veloqdb`.

## Dados de saúde

Antes de uma cópia selada com dados do Health Connect ou da Apple Saúde ir a qualquer lugar, o app pergunta uma vez para cada um dos dois e não envia nada até você concordar.
