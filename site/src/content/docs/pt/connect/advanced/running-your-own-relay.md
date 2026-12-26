---
title: Rodando o seu próprio relay
description: Como apresentar o celular e um computador por um relay que você roda, o que isso muda e o que continua com o do Veloq.
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

O relay do Veloq em `{{fact hosts.relay}}` é um auxiliar que apresenta o seu celular e um computador um ao outro. Ele vê as mensagens de configuração e os endereços das duas pontas enquanto elas se encontram, e depois sai de cena. A sua biblioteca nunca passa por ele. Se você prefere nem isso, pode rodar o seu próprio.

## O que um relay faz

Ele passa mensagens de configuração entre dois dispositivos, e mais nada. Um relay não carrega dados da biblioteca. Se os dois dispositivos não acharem um caminho direto depois de apresentados, o vínculo falha.

## Rodando um

Num computador que os dois dispositivos alcancem, rode:

```
veloq relay
```

Ele imprime o endereço para dar ao celular, terminado em barra. `--listen` escolhe o endereço e a porta de escuta, e sem ele o relay usa todos os endereços de rede do computador, na porta 8787.

Para alcançar o relay por TLS sem um segundo programa, dê a ele uma cadeia de certificados e a chave, ambos em arquivos PEM:

```
veloq relay --cert chain.pem --key key.pem
```

Ele passa a servir `wss` na mesma porta e entrega ao celular um endereço `wss://` para preencher com um nome para o qual o certificado vale. Dar só um dos dois é recusado. O relay não renova nem busca certificados, então reinicie-o depois de trocar os arquivos.

No celular, abra **{{label remoteLink.title}}**, depois **{{label remoteLink.advancedTitle}}**, e digite o endereço em **{{label remoteLink.relayLabel}}**. O celular o confere e diz **{{label remoteLink.relayAnswered}}** ou **{{label remoteLink.relayNoAnswer}}** Um campo em branco volta ao relay do Veloq. **{{label remoteLink.stunLabel}}** funciona do mesmo jeito para o servidor STUN, como `host:port`.

{{walk settings-linked-devices}}

Um convite leva junto a escolha de relay do celular, então as duas pontas se encontram no mesmo lugar. Um computador que indica um relay para si, com `veloq pair --relay`, avisa o celular do mesmo jeito.

## Servindo a página você mesmo

A página Connect é um conjunto de arquivos estáticos, e você também pode servi-los.

`veloq connect` serve a página a partir do seu computador e a abre num navegador. A página é a mesma com que o comando foi compilado. A porta fica em {{fact connect.port}}, a menos que você dê outra, porque um navegador guarda o pareamento por endereço e uma porta que mudasse começaria sem pareamento a cada vez. Uma página servida do seu próprio endereço é um vínculo à parte, separado do que você fez em `veloq.fit/connect`. Se você não quer carregar uma página web de um servidor a cada visita, esta cópia é a escolha: ela só muda quando você instala uma nova versão do comando.

Cada versão também anexa a página como um zip, para você hospedar num servidor seu. O fluxo de release atesta todo arquivo que anexa, então `gh attestation verify <file> --repo <owner>/<repo>` confere um download contra a atestação. Uma cópia compilada com `cargo install` a partir do registro de crates não é atestada.

## O que fica com o servidor auxiliar do Veloq

Duas coisas não vão para o seu relay.

- **Despertares.** Um relay seu apresenta os dispositivos e não tem rota para um despertar. O celular registra o seu despertar só no servidor auxiliar do Veloq, que atende pedidos de despertar apenas para as origens que ele lista. O servidor auxiliar do Veloq atende despertares para a própria página e para o `veloq connect` na porta padrão, em `127.0.0.1` ou `localhost`. Uma página em qualquer outra origem, inclusive essa cópia numa porta que você escolheu, não consegue acordar um Veloq fechado e só lê enquanto o app está aberto no celular. [O que o link envia](../what-the-link-sends/) explica como os despertares funcionam.
- **Uma página em https.** Uma página carregada por um endereço seguro só consegue abrir sockets seguros, então dê a essa página um relay num endereço `wss`, rodando `veloq relay` com `--cert` e `--key`, ou com um proxy TLS na frente.

Um relay que você roda é tão privado quanto a máquina em que roda, e ele consegue ler as mensagens de configuração, que citam os endereços das duas pontas. Ele não consegue ler a biblioteca, porque o canal é criptografado entre os dois dispositivos.
