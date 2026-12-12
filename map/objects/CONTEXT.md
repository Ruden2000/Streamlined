# Objects: the nouns of Streamlined

One card per noun: a type, a stored record or a module-level structure. Cards follow [the schema](../_meta/schema.md) and start as copies of [the object template](../_templates/object.md).

## Clusters

Grouped by what an editor is about to touch, not by folder.

| Cluster | Covers |
|---|---|
| [pairing](pairing/_index.md) | device identity, session keys, the six digits, pairing code and room, roster |
| [transfer](transfer/_index.md) | offers, incoming files, resume, outbox, frames, history, copies, clipboard, scanning |
| [transport](transport/_index.md) | the message protocol, WebRTC peers, the signalling Worker, push |
| [platforms](platforms/_index.md) | Windows helper and save folder, Android, the web/iPhone service worker, versions |

## Working here

- Open a cluster's `_index.md`, then one card. Each index line shows the card's status.
- A `stub` card has frontmatter only: its `entity` names the file to read.
- After adding or editing cards, run `python -I map/_tools/index.py objects/<cluster>` from the repo root, then `python -I map/_tools/links.py`.
