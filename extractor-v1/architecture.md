# Independent producer module map
Normative input/output: pinned Core docs/evidence-contract.md and schema. No duplicate financial or data contracts.
| Module | Ownership / interface | Dependencies / invariants / failures | Verification |
|---|---|---|---|
| acquisition.js | r7Config, r7Identity, r7Query, acquireEvidence | pure shared extractor/validator; bounded half-open intervals, subdivision, explicit partial coverage; unknown identity stops, no economic dedup | r7-evidence.test.js |
| gmail.js | r7Account, r7Fence, r7ReadPart, r7ScanGmail | visible Gmail DOM only; account fence, full thread enumeration, stable row order, native legacy ID, explicit timestamp; unsupported DOM stops | browser_r7_evidence.py |
| zip.js | storedZip | old tested stored ZIP primitive adapted to evidence filename/limit; no extra files | r7-evidence.test.js |
| dom.js/floating.js | safe nodes and independent launcher | reuse v0.1.5, no HTML sinks, no native rail dependence | browser_r7_evidence.py |
| ui.js | session configuration, cancellation, progress, explicit private export | no evidence persisted; account change invalidates; exclusive per-origin lock; download only after validation | browser_r7_evidence.py |
| build.mjs/metadata.txt | deterministic independent userscript | explicit source allowlist, shared pure modules isolated at build time; no legacy financial/transport code, no network permissions | hosted preflight |
| ../js/evidence.js, ../js/evidence-extractor.js | pinned shared pure validation/extraction | unchanged Core source; bundled by value, no runtime dependency | Core tests + R7 |
Historical v0.1.5 source and 24 diagnostic probes at eaae59a; not active. Root companion/ and old acquisition protocol are not used. Native DOM attributes, epoch query semantics, timestamp precision, sender display authenticity and real read side effects are unverified. Exact message occurrence repeats may be ignored across query overlaps, distinct native identities never collapse. Query subdivisions preserve only actually attempted coverage; unsplittable overflow is incomplete. Exhausted overall budget stops without export. No new permissions, no live acquisition, no Core changes. Provisional mailbox namespace dom:<key> and message namespace dom-legacy:<observed hex> preserve ambiguity until authorized native equivalence assessment. No claim these selectors work on real Gmail.

Visual/keyboard acceptance includes native dark color-scheme for date controls, keyboard opening/closing and focus restoration, 320px vertical scroll to actions, and pagehide cleanup. Manager disable/uninstall and browser-specific Gmail UI behaviour remain native G8 checks; synthetic cleanup is not proof of manager lifecycle.
