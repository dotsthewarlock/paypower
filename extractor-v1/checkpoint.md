# R7 independent v1.0.0 candidate — hosted acceptance complete

Status: R7.0–R7.8 / G1–G7 hosted candidate acceptance complete, 2026-12-11 UTC. NOT a native release or deployment. G8 native functional acceptance and G9 ChatGPT bridge retirement remain HOLD, require separate explicit authorization. No live Gmail, new permissions or production publication performed. Published Core and prior extractor remain unchanged.

## Exact evidence

- Protected Core source 0e072195bda2db111beac70c4efaa0781dfc524c; Pages 562629391484d52e4ff65f63633f30b3c4c48a22; prior v0.1.5 eaae59a6850ff1d6eb4f4fdbbd113f5045a00b4c; Labs 990e775ceb1810f94921fe6c2fe01a72824b000e. Reverified before closure.
- Initial candidate 934bf71e88aef6445e1ada7a37e98e87e2206d96: [run 48736257289](https://github.com/dotsthewarlock/paypower/actions/runs/48736257289), 240/240 tests; browser rejected initial hidden panel visibility. Correction fdfd7775e6b61681a231b3f5e68b90d4ba7fc1e4: [run 48736384685](https://github.com/dotsthewarlock/paypower/actions/runs/48736384685), all tests/browser passed; inspected four screenshots; dark calendar icon contrast improved and keyboard/scroll/cleanup coverage added.
- Final accepted runtime 0f56fce8ddca263981b9474aa51bb24d1d77223e: [run 48737952952](https://github.com/dotsthewarlock/paypower/actions/runs/48737952952), job 149822894193, success. 240/240 tests (235 protected plus five R7 tests), exact schema check, dependency advisory check, pinned Chromium 159.0.8154.6, synthetic Gmail and exact Core import. Two deterministic builds identical. Core release digest e3b7517fa458f5ebd92b011dd85236c37db21a0e0e49bfd3a416c07e8459fdb9, 31 assets, 437029 bytes. Core runtime inputs unchanged.
- Exact [hosted artifact 16497966168](https://github.com/dotsthewarlock/paypower/actions/runs/48737952952/artifacts/16497966168): outer ZIP 310977 bytes, SHA-256 9b81c62586d879fac18d0aff6560b1f525f9f532f46b3dd4f6edf73598df734a; userscript paypower-evidence.user.js 32955 bytes, SHA-256 4d6324a40e572cefd556fa0171e61cdf1b1aeefda5542610d8977941fddd5b72. Independently downloaded, CRC checked, SHA-256 and lengths matched. All five PNGs inspected: desktop-ready, desktop-complete, mobile-dark, mobile-320, mobile-320-controls. Dark date icons corrected; 320px requires vertical scroll, controls reachable and visually reviewed. No material blocking visual defect. Artifact expires 2027-03-11; exact build reproducible from pinned source via extractor-v1/build.mjs. Do not install before native authority.
- Prior bundle 79197 bytes, final 32955 bytes: 46242 bytes (58.4%) reduction; grants reduced from three to one (GM_registerMenuCommand). No new grants, external runtime dependencies, pairing, catalog, financial classification, persistent producer evidence, automatic update or network API. Only producer source/tests/workflow/docs added on isolated branch. No changes to main or Pages or canonical Labs.

## Acceptance trace

| Gate | Tests / disposition |
|---|---|
| G1 | T01–T02: deterministic explicit source build, scoped diff, AI entry point, architecture ownership/test references, historic v0.1.5 reference; read-only context audit. |
| G2 | T04,T07,T11,T12: unchanged pure Core extractor; raw fields/nulls, distinct occurrences, no suffix/unknown notice, no catalog or financial code in bundle. |
| G3 | T05,T06,T08–T10,T14: synthetic account fence/change, repeat and overlap source identity, half-open delivery scope, bounded query subdivision and overflow, all-folder query construction, unknown timestamp/inaccessible cases. Native search and identifier equivalence not certified. |
| G4 | T13,T15,T21: secret exclusion fixtures, no private fixtures or outbound requests, no persisted producer data, cancel/clear/pagehide cleanup; one previously existing grant. Actual manager disable/uninstall and side effects deferred to G8. |
| G5 | T16–T20: JSON/ZIP byte equivalence, independent exact published Core UI import and replay, immutable duplicates/alternate representations, preserved Core runtime and protected refs. Ambiguity preserved, not silently resolved. |
| G6 | T03,T05,T15,T22: synthetic floating/menu access, hidden state correction, keyboard Enter/Tab and focus restoration, light/dark, 390/320px, scroll and cancellation. All five final screenshots reviewed. |
| G7 | T01,T21: exact deterministic bundle/hash and independent artifact inspection; no automatic update, isolated candidate, recovery by abandoning candidate; native manager lifecycle remains G8. |

## Operational bounds and limitations

Session-only user-supplied unique mailbox key per mailbox reused across devices, no automated mapping. Provisional dom:<key> and dom-legacy:<16 hex> source namespace deliberately distinct from bridge IDs; not proof of Gmail API equivalence. No body-derived IDs or economic deduplication. Default seven-day interval; maximum 120 days, 128 queries, 1000 threads, 2000 matched messages and 10-minute guard. Single-page adapter subdivides overflow; unsplittable interval explicitly incomplete, exhaustion/unknown identity stops without export. Exact actual native query coverage (including spam/trash), DOM readiness, thread/message semantics, provider delivery timestamp and precision, cross-producer identity equivalence, account labels, sender authenticity, manager injection and read/unread side effects all unverified. Unknown timestamps count as parse failures and incomplete coverage; no guessed time. Partial coverage is not issuer completeness. Secret filters are conservative, not proof that arbitrary prose is safe. Synthetic test does not establish native retrieval or private operational benefit.

## Next

Separate read-only G8 SPEC, then explicit bounded native authorization if approved. Establish safe identity/scope/timestamp and operational evidence, with explicit incomplete/failure semantics, native manager behaviour, no unintended mutation and independent disable/uninstall. If equivalence unavailable preserve ambiguity, no fabricated ID. No G9 until successful G8. ChatGPT remains temporary acquisition bridge. Core localStorage and manual portable evidence contract unchanged; no Core publication or roadmap mutation under this isolated GO.
