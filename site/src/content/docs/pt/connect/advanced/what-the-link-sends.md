---
title: O que o vínculo envia
description: O que passa entre o seu celular e um computador, o que cada ajudante no caminho consegue ver e o que um dispositivo vinculado pode fazer.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---
O Connect não tem servidor que guarde a sua biblioteca. A página, o comando `veloq` e o pacote Python falam com o seu celular por um único canal criptografado entre os dois dispositivos. Esta página lista o que mais está envolvido e o que cada parte consegue ver.

{{diagram linking-a-computer}}

## Montando o vínculo

O computador mostra um convite, um QR code que dura {{fact link.pairingSeconds}} segundos. Seu celular escaneia e pergunta o que o dispositivo pode fazer antes de qualquer coisa ser compartilhada.

Os dois lados então provam que têm o segredo do convite. Cada prova é um HMAC-SHA256 sob esse segredo sobre o papel de quem envia e as impressões digitais dos dois certificados, então uma prova feita para um lado nunca passa pela do outro. Cada ponta guarda a impressão digital da outra e recusa um certificado que não bate, então um estranho no relay não consegue ocupar o lugar de nenhuma das duas. Um código digitado é mais fraco que um QR code, cujo segredo são 32 bytes aleatórios que o relay nunca vê: o código tem 60 bits, e o relay fica sabendo a sala que ele nomeia, então cada tentativa sai cara por esticar o código com Argon2id antes de a sala e o segredo serem tirados dele. Um relay que descubra um código ainda pode ocupar o lugar de qualquer uma das pontas naquele pareamento.

O segredo é gasto no primeiro uso, com prova boa ou ruim. Um vínculo então dura {{fact link.idleDays}} dias depois da última conexão, e cada conexão o renova.

## Quem vê o quê

| Ajudante | O que vê | O que nunca vê |
|---|---|---|
| A sala do relay, em `{{fact hosts.relay}}` | A oferta, a resposta, os candidatos de conexão e um adeus, e os endereços das duas pontas enquanto a sala está aberta | Qualquer dado da biblioteca. O canal é criptografado entre os dois dispositivos |
| O registro de despertar | A chave de despertar, o token de push do celular, a plataforma, uma validade e os horários dos despertares recentes | Nomes, atividades, quem você é |
| O serviço de push | Que um despertar foi enviado, e num iPhone o texto fixo "A linked browser is asking to connect" | Um nome de dispositivo ou qualquer dado |
| O servidor STUN, `{{fact hosts.stun}}` | Uma consulta de endereço | Qualquer outra coisa |
| `veloq.fit` | Que uma página estática foi buscada. Ele também fornece o código da página a cada visita | Qualquer coisa enviada pelo vínculo, a menos que o host seja tomado: é ele que escreve o código que lê a biblioteca |

A página em `veloq.fit/connect` é montada a partir de uma versão e verificada todo dia. Cada deploy grava uma lista assinada com o SHA-256 de cada arquivo, e uma tarefa diária lê a página no ar e falha diante de qualquer diferença. Isso encontra uma página alterada. Não impede uma, e deixa passar uma página servida só para um navegador. Para não confiar no host de jeito nenhum, rode `veloq connect`, que serve a página a partir do seu próprio computador.

A sala comporta dois pares, e um terceiro que entra expulsa o mais antigo. Ela aceita quatro tipos de mensagem, limita o tamanho de uma mensagem e o número que cada par pode enviar, e fecha depois de dez minutos, então não serve de duto para mais nada.

A política de segurança de conteúdo da página deixa que ela alcance a si mesma, o servidor ajudante e os hosts de tiles de mapa e de elevação, e nada além disso.

Um celular e um computador na mesma rede podem se conectar sem o relay, e a conexão então mostra **{{label connectPage.connection.pathDirect}}**. Pela internet, mostra **{{label connectPage.connection.pathInternet}}**. Uma conexão que o relay apresentou diz que foi montada por **{{label connectPage.connection.setUpRelay}}**, qualquer que seja o caminho por onde ela depois corra. O relay passa só a montagem: **{{label remoteLink.howRelay}}** Não há relay de dados, então, se os dois dispositivos não conseguem formar um caminho direto, o vínculo não funciona.

## Despertando o celular

Um navegador vinculado guarda a sua própria cópia e pode pedir ao celular que envie o que mudou mesmo com o Veloq fechado. Isso é um push, e o worker guarda a chave de despertar e o token de push do celular enquanto o vínculo durar. Ele limita um vínculo a dois despertares silenciosos por minuto e seis por hora, e a um despertar visível, uma notificação em que você toca, por dia. Um push espera no máximo um minuto pelo celular.

O celular responde por alguns segundos, e só lê. Escrever exige o Veloq na sua frente, já que uma mudança pelo vínculo deve ser uma que você consiga ver. Uma escrita com o celular bloqueado é recusada, e a página diz para abrir o Veloq no celular. Enquanto um computador está conectado, a tela do celular fica ligada.

## O que um dispositivo vinculado pode fazer

Cada vínculo tem quatro direitos, definidos no celular quando ele é criado e mudados depois em **{{label remoteLink.title}}**. Ler sempre é concedido. Editar, importar e excluir são chaves, e excluir começa desligado.

| Direito | Permite |
|---|---|
| Ler | Ler a biblioteca, exportá-la e encerrar o próprio vínculo |
| Editar | Renomear, excluir da contagem e mudar ajustes e seções |
| Importar | Trazer arquivos de atividade |
| Excluir | Remover seções, etiquetas e treinos de força |

Nenhum método exclui uma atividade, sejam quais forem os direitos. O conjunto de métodos são os {{fact link.methodCount}} que [a referência da API do vínculo](/api/) lista, no protocolo {{fact link.protocol}}.

Uma conexão guarda dezesseis pedidos de uma vez e responde **busy** a mais que isso, e toda lista é lida uma página por vez.

O país ao lado de cada conexão no celular é consultado numa tabela dentro do app, então nenhum serviço externo é perguntado, e é aproximado: ele registra onde um bloco de endereços foi alocado pela primeira vez.
