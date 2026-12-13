# Streamlined system map

A walkable map of the Streamlined code: what each part is, where its source lives, and what else moves if you change it. The code is the source of truth; cards cite it and never restate it.

## Where things live

| Path | What it holds |
|---|---|
| [CONTEXT.md](CONTEXT.md) | how to walk the map, the three universes, names that collide |
| [objects/](objects/CONTEXT.md) | one card per noun, in four clusters |
| [processes/](processes/_index.md) | the movements that actually run: pair, transfer, alert, stay present |
| [effects/](effects/CONTEXT.md) | before a change: which cards to open, and what points in from outside |
| `_meta/schema.md` | the closed card types and frontmatter fields |
| `_templates/` | blank cards: a new card is a copy |
| `_tools/` | `index.py` rebuilds each `_index.md`; `links.py` checks every link |

## Route by question

| If you are asking | Open |
|---|---|
| what is device identity, pairing, the six digits, the roster | [objects/pairing/_index.md](objects/pairing/_index.md) |
| how a file is offered, streamed, resumed, saved or blocked | [objects/transfer/_index.md](objects/transfer/_index.md) |
| how messages travel: protocol, WebRTC, the Worker, push | [objects/transport/_index.md](objects/transport/_index.md) |
| Windows, Android, web/iPhone specifics, versions | [objects/platforms/_index.md](objects/platforms/_index.md) |
| how pairing, a transfer, an alert or reconnecting runs, step by step | [processes/_index.md](processes/_index.md) |
| what a change will hit | [effects/CONTEXT.md](effects/CONTEXT.md) |
| what a word means in this codebase | [CONTEXT.md](CONTEXT.md) |

## Rules

- Open one cluster index, then one card. Never read all of `objects/`.
- A card marked `stub` has no verified claims yet: read its `entity` file instead.
- Cards cite a commit (`verified:`). If the code has moved since, treat the card as a map of intent and re-read the cited file before relying on a line number.
- After adding or changing cards, run `python -I map/_tools/index.py map/objects/<cluster>` (or `map/processes`) and `python -I map/_tools/links.py` from the repo root.
