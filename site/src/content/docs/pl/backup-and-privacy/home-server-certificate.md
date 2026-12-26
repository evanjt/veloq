---
title: "Certyfikat serwera domowego"
description: "Dlaczego serwer WebDAV albo Nextcloud w domu może nie przejść testu połączenia i jak zaufać jego certyfikatowi na telefonie."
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

Serwer WebDAV albo Nextcloud, który prowadzisz w domu, może używać certyfikatu, któremu twój telefon nie ufa. Jego urząd to taki, którego telefon nigdy nie dostał. Gdy tak się dzieje, **Testuj połączenie** mówi:

> Certyfikat tego serwera nie jest zaufany dla tego telefonu.

Masz dwa sposoby, żeby to obejść. Użyj certyfikatu od publicznego urzędu, co nie wymaga niczego instalować. Albo zainstaluj na telefonie certyfikat urzędu, który podpisał certyfikat twojego serwera, jak niżej.

## Na Androidzie

1. Skopiuj plik certyfikatu urzędu na telefon.
2. Otwórz **Ustawienia**, potem **Zabezpieczenia**, potem **Szyfrowanie i dane logowania**.
3. Wybierz **Zainstaluj certyfikat**, potem **Certyfikat CA**, i wskaż plik.

Android ufa urzędowi zainstalowanemu w ten sposób dla twojego serwera kopii zapasowych. Nigdy nie ufa mu dla własnych usług Veloq, więc urząd na telefonie nie może czytać ruchu między aplikacją a intervals.icu czy veloq.fit.

## Na iPhonie

1. Zainstaluj profil z certyfikatem urzędu. Otwórz plik na telefonie i postępuj zgodnie z komunikatami.
2. Otwórz **Ustawienia**, potem **Ogólne**, potem **Informacje**, potem **Ustawienia zaufania certyfikatów** i włącz tam ten urząd.

## Potem sprawdź jeszcze raz

Naciśnij **Testuj połączenie** w formularzu WebDAV. Jeśli nadal zgłasza certyfikat, urząd nie jest tym, który podpisał certyfikat serwera, albo profil lub plik nie został zainstalowany.
