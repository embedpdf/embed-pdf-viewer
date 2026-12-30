# Repository agent guidance

The repository's conventions are in
[`docs/conventions/README.md`](docs/conventions/README.md): the architecture,
state and sync, events, plugins, testing, naming and comments, and the
boundary-specific laws. Use
[embedpdf-conventions](.agents/skills/embedpdf-conventions/SKILL.md) to find
the documents that own a change; it routes each change to the smallest
relevant set instead of loading every convention.

A version number that says which rules an answer was made with
(`SIGNATURE_POLICY_VERSION`, `PAGE_TEXT_VERSION`, the `FIELDS` numbers of
`EngineValues.ts`, …) moves once per release, never once per commit or pull
request. Before raising one, read it at the last release tag. When it is
already higher, keep it: every change until the next release shares that
number. The rule is in
[api-evolution.md](docs/conventions/api-evolution.md#who-raises-one).

Use [embedpdf-changesets](.agents/skills/embedpdf-changesets/SKILL.md) when
creating or auditing pull-request changesets. This repository requires one
changeset file per directly affected package; never combine packages in one
file.
