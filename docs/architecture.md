# PayPower core architecture — active module inventory

Release status: see roadmap and checkpoint; this inventory describes the v1 runtime. This is a module map, not a second financial/data contract. Runtime delivery authority: `tools/pwa-assets.json`; generated icons and worker are build outputs. All runtime modules use local deterministic inputs; only the persistence boundary mutates the financial workspace. The independent producer reference is not shipped. No runtime external dependencies, backend or acquisition permissions.

## Ownership and interfaces

| Path | Responsibility / interface | Dependencies and boundaries | Invariants / failure | Verification |
|---|---|---|---|---|
| js/evidence.js | normalize/parse/merge evidence, source and representation hashes | Web Crypto; evidence contract/schema | Strict facts, immutable union; reject invalid fields/hashes | evidence-v1.test.js |
| js/evidence-workspace.js | validate/encode/parse workspace, import/merge, append decisions, event anchors | evidence, financial-model, settings-model | Typed DAG and references, limits, no IO; reject invalid state | evidence-workspace-v1.test.js |
| js/evidence-persistence.js | createWorkspaceStore, openBrowserWorkspaceStore; load/commit/canWrite/subscribe | workspace, localStorage, Web Locks, browser storage events | One key, opaque snapshot, exclusive atomic write; stale/quota fail closed; no financial interpretation | evidence-workspace-v1.test.js; browser_v100_pwa.py |
| js/evidence-projection.js | projectEvidenceWorkspace, projectionBasis, literal issuer parsing | workspace, evidence, financial-model, settings, contracts | Derived engine inputs; reversible sender-compatible exact-content aliases; metadata enrichment; status-only nonfinancial evidence; bounded historical coverage recovery; ambiguity blocks; no persisted projections | evidence-projection-v1.test.js |
| js/onboarding.js | derived candidate groups and reviewed registration action preparation | existing projection; no IO or ownership inference | incompatible names, registered or ambiguous suffixes remain manual review | onboarding.test.js; hosted onboarding browser |
| js/evidence-review.js | evidence review DOM and user callbacks | view helpers, workspace/evidence review data | No independent mutation or financial inference; explicit review | browser_v100_pwa.py |
| js/app.js | controller, user intents, shared snapshot/projection, rendering | persistence, workspace, projection, views, engine, policy, ZIP, download | Single mutation path; no direct physical storage coordination; suppress material-blocked advice | browser_v100_pwa.py; foundational architecture test |
| js/financial-model.js | shared financial shape/record/card validation | validation, domain contract | Integer cents, explicit identities; reject invalid records | existing financial/model regression; evidence-projection-v1.test.js |
| js/settings-model.js | defaults and typed planning configuration validation | domain contracts | Settings are workspace decisions, no separate writes | existing settings regression; workspace tests |
| js/contracts.js | expose pinned domain/model definitions | contracts-data | No independent policy changes | protected regression suite |
| js/contracts-data.js | release-pinned financial/model data | static contract data | Reference exact pinned contract; no mutation | contract regression/preflight |
| js/policy.js | durable policy and bounded temporary comparison parser | policy-data, contracts | No silent persistent policy overrides | protected policy tests |
| js/policy-data.js | pinned velocity policy data | static data | Match durable policy asset | protected policy tests |
| js/engine.js | reconciliation, balances, velocity, account evaluation, time windows | financial-model, policy, contracts, adaptive modules | Preserve account isolation, cents and timing; distinct historical/forward/prospective APIs not presumed equivalent | protected engine regression; projection equivalence |
| js/adaptive-alignment.js | bounded adaptive alignment calculations | domain financial inputs | Preserve existing proof limits and uncertainty | protected adaptive regression |
| js/adaptive-fifo-proof.js | bounded historical execution feasibility proof | domain inputs | No unverified proof promoted to observed evidence | protected proof regression |
| js/planning.js | load/payment planning and constraints | financial engine/contracts | No payment execution; preserve modeled constraints | protected planning regression |
| js/decisions.js | recommendation/funding/forecast consumers | engine, policy, planning, contracts | Account-scoped evaluation; shared context; distinct methods retained | protected decision regression |
| js/views.js | presentation, forms, callbacks, operational diagnostics | engine, planning, decisions, workspace, policy | No persistence; accessible responsive views; no separate financial authority | protected view tests; browser_v100_pwa.py |
| js/zip-import.js | bounded single JSON/ZIP decoding | financial-model limits | Reject malformed, oversized, unexpected archives | ZIP regression; hosted import |
| js/pwa.js | worker registration and update diagnostics | browser service worker | Explicit compatible update, natural waiting fallback, no private data | browser_v100_pwa.py |
| lib/storage.js | file download helper; retained generic helpers | browser Blob/URL | Active caller uses download only; no extra financial store | browser backup/policy export |
| lib/validation.js | primitive validation helpers | none | Strict domain value checks | protected regression |
| index.html / style.css | semantic shell and styling | controller and PWA | CSP and existing responsive UX preserved | hosted visual and keyboard/reflow |
| manifest.webmanifest | installation identity | generated icons | Relative scope/start and static assets | hosted PWA |
| service-worker.js / icons/* / .nojekyll | generated/static delivery assets | build-pwa.mjs; allowlist | Exact inventory, coordinated handoff or natural waiting, static only | hosted deterministic packaging/offline/rollback |
| docs/bill-pay-velocity-rules.json | durable policy download asset | pinned policy-data | Financial contract unchanged | policy preflight |

## Non-runtime modules

`js/evidence-extractor.js`: transitional pure producer reference, empirical extraction and secret exclusion; input native message identity and authorized scope; no financial reasoning or storage. Tests: evidence-projection-v1.test.js. Real Gmail acquisition requires separate authorization and functional acceptance; neither is granted here. This source is not a core dependency.

`tools/build-pwa.mjs`, `tools/pwa-assets.json`, `tools/pwa-retire.js` and validation workflows: build/delivery or test-only tools, not financial authority. Hosted-only synthetic validation. Historical source and docs not in active inventory are classified by [history index](history.md), with historical regression tests retained. Never infer active runtime use from test imports.

## Operational boundaries

Evidence and workspace contracts own input/output semantics; financial contracts and exact selected implementation own domain rules. Core localStorage is authoritative and portable workspace JSON/ZIP is its transport representation, not a second ledger. One active snapshot, one mutation path, no automatic sync. The controller sees write capability and change notifications, not storage internals. Same-origin trust is unchanged; namespacing does not isolate secrets. Projection errors before commit reject the mutation, stale-state errors require reload. Existing advanced historical financial algorithms are retained unless equivalence is demonstrated. No speculative storage backend or plugin framework.

## Active v1.1 forward scheduling
`forwardSchedulingEvents` / `createForwardSchedulingEvaluation` and `forwardSchedulingForecast` share the existing window, funding and reload calculators. The active path uses posted history, observed cash and live inventory, with funding-bounded inferred exposure. Legacy prospective/adaptive adapters remain explicit regression and compatibility paths; they are not operational scheduling authority. See [v1.1 checkpoint](v110-checkpoint.md).

## v1.1.1 candidate affected boundary
Active forward scheduling uses the pure fundedCreationUpper chronological cap over unresolved creations, same scoped evaluation and legacy compatibility paths. Evidence cash, aggregate conditional surplus and actionable funding remain separate. Reissue candidates are derived review-only; persistence and producer contracts unchanged. See v111-checkpoint.md.

## v1.2.0 candidate
Typed issuer-limit streams use the workspace graph and projection. engine.js owns reverse reconciliation, settlement and window-scoped bounds. decisions.js applies them before forward funding and exposes verification requirements. app.js provides issuer entry and compatible export. views.js presents the same assessment on decision surfaces. See v120-checkpoint.md.

## v1.2.1 reconciliation safety
js/reconciliation-bounds.js provides pure interval sweeps and bounded cross-window calculations. engine.js supplies scoped anchors, cash checkpoints and the existing work budget. decisions.js compares funded prefixes and keeps the conservative plan. views.js presents verification per action. See v121-checkpoint.md.

## v1.3.5 unified evaluation
The normalized projection enters js/engine.js once per account and evaluation time. Reports, anchors, residuals and joint rolling margins precede allocation. Each outstanding group preserves member-specific feasible intervals and one cash upper bound. Neither a balance residual nor an elapsed estimate confirms settlement. Explicit evidence and unique matches consume a posting exclusively. js/decisions.js uses the scoped report and events for funding, deadline stability and the separate conditional forecast. js/views.js reads the same result across Overview, Reload and Schedule. No derived decision is persisted. The interval index bounds aggregate usage by count and time span. A feasible conditional history must have a concrete replay. Cash-only prefixes can retain full exclusive reserves while checking all possible notice velocity at every deadline. Horizon totals require independent confidence. Tests in tests/v130-unified.test.js supplement the active C01–C28 suite.

The interval index tests joint spacing before projection. Owned settlements precede residual screening. Conditional histories replay separately. Each forecast horizon reports completeness independently from the actionable payment prefix.

The evidence projection supplies nonpersistent merchant context and reversible session checks. The engine owns adjustment classification and exclusive posting candidates. Decisions replay one conditional history through existing schedule and funding calculators. No alternative ledger or workspace format.

v1.3.5 exposes existing conditional replay rows and loads to one presentation selector in js/views.js. Only the presentation copy labels conditional actions for verification. Financial eligibility, settlement, funding, horizon completeness and batch inclusion remain calculator-owned. Custom Schedule controls do not change default account projections.

## v1.3.6 controlled update

js/app.js owns edit, import and session readiness. js/pwa.js requests a synchronous interaction lock, verifies the worker identity and reloads once after controller transition. tools/pwa-worker.js.in verifies the cache and coordinates scoped windows with MessageChannel. No new stored state or application data crosses this boundary. See [handoff and recovery](v136-checkpoint.md).

## v1.3.7 operational clarity

js/views.js groups only conditional display copies inside one selected account and scenario. Exact load time, deadline, single projection owner, payment identity and verification must agree. Child allocations stay inspectable. Cobalt and eligible batches consume original inputs. Rolling labels use the evaluation clock and existing projected rows. The decision model remains the sole authority for principal, funding and verification.

## v1.3.8 UX Simplification

The view layer owns mobile presentation. Reload uses unchanged eligible batch entries and the selected conditional prefix with separate subtotals. Schedule partitions display rows at the existing 31-day instant. Activity places transactions before optional review, with a single insertion point adjustment in app.js for nonblocking evidence. Blocking paths, workspace operations, decisions, acquisition and update semantics are unchanged. More details use native disclosures and existing in-memory focus restoration.
