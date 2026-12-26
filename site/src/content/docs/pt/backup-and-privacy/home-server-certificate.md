---
title: O certificado de um servidor doméstico
description: Por que um servidor WebDAV ou Nextcloud em casa pode falhar no teste de conexão, e como confiar no certificado dele no seu telefone.
sidebar:
  order: 11
translatedFrom: 5d1c96b637075478f3e48224be471f5843fab8d8
claims:
  - says: Android trusts an authority installed on the phone for the backup server, and never for the app's own services.
    proof: src/plugins/with-plain-http-transport.js
  - says: A certificate the phone does not trust fails the connection test with its own message, and the form links to this page under it.
    proof: src/features/settings/components/WebdavConfigForm.tsx
  - says: A certificate from a public authority is trusted without installing anything, and the message says so.
    proof: src/features/settings/lib/autobackup/webdavTestMessage.ts
---

Um servidor WebDAV ou Nextcloud que você mantém em casa pode usar um certificado em que o seu telefone não confia. A autoridade dele é uma que o telefone nunca recebeu. Quando isso acontece, **Test connection** mostra:

> This server's certificate is not trusted by this phone.

Você tem dois caminhos. Usar um certificado de uma autoridade pública, que não exige instalar nada. Ou instalar no telefone o certificado da autoridade que assinou o certificado do seu servidor, como abaixo.

## No Android

1. Copie o arquivo do certificado da autoridade para o telefone.
2. Abra **Configurações**, depois **Segurança**, depois **Criptografia e credenciais**.
3. Escolha **Instalar um certificado**, depois **Certificado de CA**, e selecione o arquivo.

O Android confia numa autoridade instalada assim para o seu servidor de backup. Nunca confia nela para os serviços do próprio Veloq, então uma autoridade no telefone não consegue ler o tráfego entre o app e o intervals.icu ou o veloq.fit.

## No iPhone

1. Instale o perfil que contém o certificado da autoridade. Abra o arquivo no telefone e siga as instruções.
2. Abra **Ajustes**, depois **Geral**, depois **Sobre**, depois **Ajustes de Confiança de Certificado**, e ative a autoridade ali.

## Depois, teste de novo

Toque em **Test connection** no formulário WebDAV. Se ele ainda reclamar do certificado, a autoridade não é a que assinou o certificado do servidor, ou o perfil ou arquivo não foi instalado.
