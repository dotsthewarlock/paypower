# PayPower RWA — personal Labs workspace

Current production release: **v0.6.1**. This isolated source candidate is **v0.7.0**, confirmed-payment-first forward planning; acceptance pending. [Open PayPower](https://dotsthewarlock.github.io/paypower/). Hosted synthetic acceptance and Pages deployment succeeded; private operational acceptance and independent live served-byte verification remain unverified. Development HOLD; no new implementation or publication authority.

Decision-first local browser dashboard: payment opportunities and Schedule, reload funding, optional historical diagnostics, activity and reversible corrections, local profiles/cards, canonical JSON acquisition and private full workspace backup. PayPower is the RWA, not a separate consumer. No runtime dependencies, backend, Gmail, payment execution, sync or telemetry. All calculations run in the browser; forecasts are conditional planning, not issuer guarantees.

Use only a trusted browser/profile and trusted owner-controlled sibling applications. Standard GitHub Pages shares an origin; storage keys do not provide isolation or encryption. Keep private backups outside source control. Preserve RC2 storage. Verify issuer evidence and primary load card before acting.

## Living documentation

| Responsibility | Authority |
| --- | --- |
| Release state, milestones and holds | [docs/roadmap.json](docs/roadmap.json) |
| Forward planning and optional AI audit semantics | [docs/RECONCILIATION.md](docs/RECONCILIATION.md) |
| Acceptance, exact revisions and historical evidence | [docs/validation.md](docs/validation.md) |
| Canonical transaction format | [docs/data-contract.md](docs/data-contract.md), [schema](docs/transaction-schema.json), [fingerprints](docs/fingerprint-spec.md) |
| Acquisition, storage and privacy | [docs/import-export-policy.md](docs/import-export-policy.md) |
| Compatibility and recovery | [docs/migration-rollback.md](docs/migration-rollback.md) |
| Release-pinned financial/model contracts | [contract directory](docs/v060-contracts/), interpreted by the runtime |
| Labs adoption | [docs/library-adoption.md](docs/library-adoption.md); [living Labs standard](https://github.com/dotsthewarlock/labs-library/blob/main/workflow/STANDARD.md) |

Version-specific specifications, proposal manifests and earlier reconciliation models preserve historical decisions; they do not define current release state or confer authority. Use the roadmap and validation checkpoint first. Historical README preserved at [the accepted runtime revision](https://github.com/dotsthewarlock/paypower/blob/3c71a1c0cd5c773947ecdbb50a7d16f00535fa80/README.md).

## Development

Node 22+ regression suite: `npm test` in the authorized hosted validation environment. Use trusted synthetic fixtures only; AI-managed hosted validation, no owner-local QA or assistant-local substitute. Existing PayPower-specific procedural release enforcement requires exact candidate evidence, explicit publication authority, expected-head protection, deployment verification and rollback readiness. No server-enforced protection is asserted. R7/R8 and container security HOLD remain.
