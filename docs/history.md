# Historical context index — non-normative

Historical source, tests, specifications, policies and validation evidence are retained in Git. Do not use their release states, approvals, holds or superseded data contracts as current instructions. Current authority: [roadmap](roadmap.json), [architecture](architecture.md), [evidence contract](evidence-contract.md), [workspace contract](workspace-contract.md), [current checkpoint](v103-checkpoint.md).

| Historical record | Exact reference |
|---|---|
| Pre-consolidation roadmap (all prior stages/releases) | [snapshot](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/roadmap.json) |
| Historical validation (full 76k-character record) | [snapshot](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/validation.md) |
| Original v1.0 acceptance and gate history | [snapshot](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/v100-checkpoint.md) |
| Earlier v1 specification | [snapshot](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/v100-spec.md) |
| Earlier reconciliation guidance | [snapshot](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/RECONCILIATION.md) |
| Earlier recovery and import policy | [recovery](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/migration-rollback.md), [import/export](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/import-export-policy.md) |
| All earlier source/docs/tests | [exact tree](https://github.com/dotsthewarlock/paypower/tree/2e4476b7e2374d28ce26730cdd9257fa65a215b3/) |
| Protected production | [v0.8.3 tree](https://github.com/dotsthewarlock/paypower/tree/d94a7ad11ca7930fa9794fb1a89af84229aa76cd) |
| Independently validated v1 runtime | [96d3b38](https://github.com/dotsthewarlock/paypower/tree/96d3b38add1a2280efc72609eeed3490d9bed71e) |
| Pre-foundation preserved candidate | [archive branch](https://github.com/dotsthewarlock/paypower/tree/archive/v100-localstorage-accepted) |

Lifecycle classification: the runtime allowlist defines delivered assets; the architecture inventory defines their ownership. Other `js/` and `lib/` source not reachable from that allowlist is retained historical/reference code (except the independent pure evidence extractor, which is transitional producer reference). Version-specific proposal/contract/checkpoint files outside the active authority links are historical references; release-pinned financial model inputs remain normative only for the explicitly selected runtime semantics. Tests and workflows are development/verification assets, not shipped runtime or authority. Historical tests may intentionally import old modules; they do not re-enable them in production. No historical code or user data is destroyed by this classification.

Explicit historical source families: `companion/` (earlier Gmail companion, not active and not the current independent candidate), `js/acquisition-protocol.js`, `js/acquisition-ui.js`, `js/companion-import.js`, `js/import-recovery.js`, `js/model.js`, `js/proposal4-extraction.js`, `js/proposal4-observations.js`, `js/reconciliation.js`, `js/settings.js`, `js/workspace.js`. Their source and historical tests are retained, not loaded by the v1 core. `js/evidence-extractor.js` is the independent transitional reference. Historical workflows remain branch-scoped verification records, not active release authority. The v1.0.0 validation entry points are retained historical evidence. The v1.0.1 acceptance entry point `v101-onboarding.yml` is historical. The v1.0.2 acceptance entry point `v102-exact-copy.yml` is historical. The current v1.0.3 acceptance entry point is `v103-status-only.yml`; see the current checkpoint for exact evidence.
