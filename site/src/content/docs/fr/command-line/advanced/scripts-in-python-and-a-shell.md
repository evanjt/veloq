---
title: Des scripts en Python et en shell
description: Joindre le téléphone depuis un script avec le paquet Python veloq, un shell, JavaScript ou Go, et comment chacun se lance aujourd'hui.
sidebar:
  order: 4
translatedFrom: 1696d20473473e20bb782e410a2aef6e6958d91b
claims:
  - says: The Python package needs Python 3.11 or later.
    proof: python/veloq/pyproject.toml
  - says: veloq.connect pairs by QR code or by code, and takes the rights to ask for, an address, a relay, a STUN server and direct only.
    proof: python/veloq/src/veloq/connect.py
  - says: The Python package keeps its pairing in a file of its own, which VELOQ_LINK_STATE moves, apart from the command's.
    proof: python/veloq/src/veloq/connect.py#state_path
  - says: The package has five example scripts.
    proof: python/veloq/examples
  - says: The package is built into a wheel with maturin.
    proof: python/veloq/pyproject.toml
  - says: A shell, JavaScript and Go example each drive the command, and a Rust example drives the client crate.
    proof: modules/veloqrs/rust/veloqrs/examples/link
  - says: The Connect page's Script button stays hidden until the package is published.
    proof: web/connect/linkPublished.json
  - says: The crate is named veloq-cli and the binary it builds is veloq, and the crate is not published.
    proof: modules/veloqrs/rust/veloq-cli/Cargo.toml
  - says: A release build of the command stops unless the Connect page it embeds has been built.
    proof: modules/veloqrs/rust/veloq-cli/src/embed_check.rs
  - says: The Rust client has one example, a full flow that pairs, reads, exports and reconnects.
    proof: modules/veloqrs/rust/veloq-link-client/examples/link_flow.rs
---

Un script atteint ta bibliothèque comme le fait la page Connect, en demandant au téléphone. Il n'y a pas d'adresse web à appeler ni de fichier à lire, donc un script passe par la commande `veloq`, le paquet Python ou le client Rust.

Ni la commande ni le paquet ne sont encore sur un index de paquets. D'ici là, chacun se compile depuis un clone des sources de Veloq.

## Python

Le paquet demande Python 3.11 ou plus récent. Il est asynchrone :

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` appaire la première fois et renvoie ensuite le téléphone. `by` vaut `"qr"` ou `"code"`, et `scope` désigne les droits à demander, la lecture étant toujours incluse. Le premier appel appaire, et affiche un code QR à scanner dans **{{label remoteLink.title}}**, ou avec `by="code"` un code de douze caractères à y saisir. Une méthode s'appelle comme un attribut, `phone.feed.page(limit=5)`, ou par son nom avec `phone.call("feed.page", {"limit": 5})`. Le paquet a aussi `import_files`, `export_library` et `discover`, et une réponse en tableau devient une table pandas avec `to_pandas()`.

Le paquet garde son appairage dans `veloq-link-python.json` sous `XDG_CONFIG_HOME`, ou sous `~/.config` à défaut, ou dans le fichier que nomme `VELOQ_LINK_STATE`. Ce fichier est distinct de celui de la commande, donc Python et la commande ont chacun leur propre liaison.

Quand le téléphone a retiré l'ordinateur, `connect` échoue et le dit si le téléphone répond. S'il ne répond pas, un ordinateur retiré et un téléphone absent se ressemblent, donc l'erreur propose aussi `connect(pair=True)`. Cet appel appaire de nouveau, montre encore le code ou le code QR, et garde le nouvel appairage à la place de l'ancien une fois que l'athlète l'a accepté. Sans `pair=True`, le paquet n'appaire jamais de lui-même, donc un téléphone simplement absent est rejoint à nouveau.

### Le compiler depuis un clone

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Les exemples

`python/veloq/examples` contient cinq scripts : `connect_and_list.py` appaire et liste les activités les plus récentes, `training_summary.py` affiche les chiffres de forme de cette semaine, de ce mois et des trois et six derniers mois, `import_folder.py` importe un dossier ou un zip, `export_library.py` exporte une période en zip, et `flow.py` appaire, liste, lit une activité, l'exporte et se reconnecte. Ceux qui lisent ne demandent que le droit de lecture.

## Un shell, JavaScript ou Go

Le dossier d'exemples de `veloqrs`, sous `link/`, contient `flow.sh`, `flow.mjs` et `flow.go`, qui lancent chacun la commande `veloq` et lisent son JSON : appairer, lister les activités récentes, en lire une, l'exporter et se reconnecter. Ils ne demandent que le droit de lecture. Compile d'abord la commande depuis un clone, avec `cargo install --debug --path` sur le crate `veloq-cli`, qui produit le binaire `veloq`. Une compilation de version refuse de se faire tant que la page Connect qu'elle embarque n'est pas construite, donc utilise la compilation de débogage depuis un clone.

## Rust

Le crate client, `veloq-link-client`, n'est pas publié non plus. `cargo run -p veloq-link-client --example link_flow`, depuis l'espace de travail Rust d'un clone, lance le même parcours en Rust.

## Le bouton Script

La page Connect a un bouton Script qui montre ces montages. Il reste caché tant que le paquet n'est pas publié, donc une page que tu sers toi-même ne l'affichera pas encore.
