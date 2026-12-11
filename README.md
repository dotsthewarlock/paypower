# PayPower RWA — personal Labs workspace

Current protected production: **v0.8.3** (source d94a7ad11ca7930fa9794fb1a89af84229aa76cd, Pages 2bdaf62681e9186f3c81e3d9d2ef25ebcfee0430). Isolated **v1.0.0** evidence-first candidate; publication conditional on full acceptance. [Open PayPower](https://dotsthewarlock.github.io/paypower/).

Decision-first local browser dashboard: payment opportunities and Schedule, reload funding, optional historical diagnostics, activity and reversible corrections, local profiles/cards, immutable evidence JSON/ZIP acquisition and mergeable private full workspace backup. PayPower is the RWA, not a separate consumer. No runtime dependencies, backend, Gmail, payment execution, sync or telemetry. All calculations run in the browser; forecasts are conditional planning, not issuer guarantees.

Use only a trusted browser/profile and trusted owner-controlled sibling applications. Standard GitHub Pages shares an origin; storage keys do not provide isolation or encryption. Keep private backups outside source control. Preserve all historical storage namespaces. Verify issuer evidence and primary load card before acting.

## Core and acquisition lifecycle

PayPower Core owns the evidence contract, import validation, local workspace, deterministic reconciliation and financial planning. Manual JSON/ZIP evidence import and mergeable workspace backups are permanent baseline capabilities. The core does not depend on a particular producer, Gmail permissions, an acquisition script or a transport integration. Routine ChatGPT acquisition is a temporary bridge; retire it immediately upon independent functional acceptance of the Gmail script companion. The script is a replaceable transitional utility; future OAuth and/or native email handlers are reserved alternatives, not authorized implementations. Each producer has independent versioning, permissions, acceptance and retirement. See [normative producer lifecycle](docs/evidence-contract.md#producer-independence-and-lifecycle) and [roadmap](docs/roadmap.json).

## Living documentation

| Responsibility | Authority |
| --- | --- |
| Release state, milestones and holds | [docs/roadmap.json](docs/roadmap.json) |
| Forward planning and optional AI audit semantics | [docs/RECONCILIATION.md](docs/RECONCILIATION.md) |
| Acceptance, exact revisions and historical evidence | [v1 specification](docs/v100-spec.md), [v1 checkpoint](docs/v100-checkpoint.md), [historical validation](docs/validation.md) |
| Evidence acquisition | [docs/evidence-contract.md](docs/evidence-contract.md), [schema](docs/evidence-schema.json) |
| Evidence-first workspace | [docs/workspace-contract.md](docs/workspace-contract.md), [schema](docs/workspace-schema.json) |
| Historical canonical contract | [docs/data-contract.md](docs/data-contract.md), [schema](docs/transaction-schema.json), [fingerprints](docs/fingerprint-spec.md) |
| Acquisition, storage and privacy | [docs/import-export-policy.md](docs/import-export-policy.md) |
| Compatibility and recovery | [docs/migration-rollback.md](docs/migration-rollback.md) |
| Release-pinned financial/model contracts | [contract directory](docs/v060-contracts/), interpreted by the runtime |
| Labs adoption | [docs/library-adoption.md](docs/library-adoption.md); [living Labs standard](https://github.com/dotsthewarlock/labs-library/blob/main/workflow/STANDARD.md) |

Version-specific specifications, proposal manifests and earlier reconciliation models preserve historical decisions; they do not define current release state or confer authority. Use the roadmap and validation checkpoint first. Historical README preserved at [the accepted runtime revision](https://github.com/dotsthewarlock/paypower/blob/3c71a1c0cd5c773947ecdbb50a7d16f00535fa80/README.md).

## Development

Node 22+ regression suite: `npm test` in the authorized hosted validation environment. Use trusted synthetic fixtures only; AI-managed hosted validation, no owner-local QA or assistant-local substitute. Existing PayPower-specific procedural release enforcement requires exact candidate evidence, explicit publication authority, expected-head protection, deployment verification and rollback readiness. No server-enforced protection is asserted. Independent R7 companion implementation, live authorization and deployment, R8 automatic synchronization and container/security holds remain unless separately authorized. They are not core RWA release dependencies.
