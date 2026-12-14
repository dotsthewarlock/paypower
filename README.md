# PayPower RWA

Decision-first local financial planning workspace. Immutable email evidence, reversible typed decisions, account-isolated financial projections, one localStorage workspace and portable JSON/ZIP backup/merge. No backend, automatic synchronization or payment execution. [Open production](https://dotsthewarlock.github.io/paypower/).

Start AI development with [AGENTS.md](AGENTS.md). The [roadmap](docs/roadmap.json) is the sole current release/priority record; [architecture](docs/architecture.md) maps active modules; [published checkpoint](docs/v105-checkpoint.md) and [v1.1 candidate checkpoint](docs/v110-checkpoint.md) record exact acceptance and outstanding work.

| Topic | Authority |
|---|---|
| Evidence and producer lifecycle | [contract](docs/evidence-contract.md), [schema](docs/evidence-schema.json) |
| Workspace, localStorage and portability | [contract](docs/workspace-contract.md), [schema](docs/workspace-schema.json) |
| Financial semantics | [reconciliation](docs/RECONCILIATION.md), release-pinned domain contracts and runtime |
| Privacy/import | [policy](docs/import-export-policy.md) |
| PWA | [delivery contract](docs/PWA.md) |
| Recovery | [migration/rollback](docs/migration-rollback.md) |
| Foundation SPEC / current validation | [spec](docs/v100-spec.md), [validation index](docs/validation.md) |
| Historical context | [history index](docs/history.md) |
| Labs | [adoption](docs/library-adoption.md) |

Use only trusted browser/profile and owner-controlled same-origin siblings. Storage is not encryption or isolation; keep private evidence outside public repository/CI. Verify issuer evidence before acting. Independent producers are optional; routine ChatGPT acquisition retires once the Gmail script is independently accepted. No new permissions or future modules are implied. Hosted synthetic validation only, explicit authorization and guarded release.
