# PayPower workspace v1 — clean-slate candidate

Status: authorized candidate implementation; not an accepted production format. The acquisition contract is evidence-schema.json / evidence-contract.md. Workspace semantic authority is js/evidence-workspace.js, and one-key persistence is js/evidence-persistence.js. Financial projection and UI integration are implemented and hosted-tested on the isolated candidate. See v100-checkpoint.md for acceptance and outstanding cutover gates.

## Lean persistent envelope

paypower.workspace.v1 has exactly format, evidence (normalized paypower.evidence.v1 register), decisions (typed immutable revisions), imports (session provenance). Event and configuration registers are logical projections, not independently persisted copies. This avoids two financial authorities. Event anchor = SHA-256 compact JSON ["pp-event-v1",source_id]; manual plan anchor = SHA-256 ["pp-plan-v1",plan creation UUID]. Every observation survives, including alternate representations. No source or content hash depends on classification. Explicit association can resolve source anchors to an existing event; alias references remain valid. Association cycles and incompatible facts must block affected financial projection until reviewed. Never infer equivalence solely from matching amount/time or hash.

Decisions have id (lowercase UUIDv4), at (UTC milliseconds), stream, kind, authority=user, parents (sorted unique decision IDs, at most 64), value. The stream is a typed semantic target. Root decisions have no parents. A revision lists every reviewed head of its stream. Revisions form an acyclic DAG; no cross-stream parent. Competing heads are an explicit conflict, even if payloads appear equal. No last-write-wins. A reverse decision has value.restore (null to retract or a nonreverse ancestor ID to restore); immutable history remains. Deterministic rules remain derived; durable overrides are user-authorized. Configuration/card/profile/settings are typed streams. Import sessions have UUID, timestamp, normalized package hash, received/added/duplicates and optional producer/exported_at. Source observation conflicts retain both representations. A user select_representation decision identifies an exact source fingerprint, not a replacement of original evidence.

## Stream and value semantics

- classification:<event hash> / classify: known supported financial type, never manual plan.
- association:<event hash> / associate: another event anchor, not self; projection validates economic compatibility and resolves aliases.
- resolution:<event hash> / resolve: {status: matched|cancelled|not_pending, posted_event: hash|null}; projection validates account, principal, posting and exclusive outcome.
- card:<local ID> / register_card or update_card: validated physical card configuration (user authority, suffix preserved on revision in projection, explicit replacement only).
- profile:<account ID> / profile: {label,archived,current}; projection validates ownership.
- exclusion:<event hash> / exclude: boolean; original evidence preserved.
- distinct:<event hash> / distinct: boolean confirmation of distinct events when identical facts are otherwise ambiguous.
- assignment:<event hash> / assign_card: explicit physical card ID.
- representation:<source hash> / select_representation: existing evidence fingerprint.
- plan:<event hash> / plan: card_id, amount_cents, occurred_at, scheduled_at, scheduled_precision.
- upcoming:<card ID> / upcoming: observed_at, basis, rows (Toronto dates and cents).
- setting:<known setting key> / setting: validated per-field value.
- reverse: existing stream, restore prior nonreverse ancestor or null.

References must exist in retained source, card or manual-plan history; active projection additionally checks effective relationships and account isolation. Neither presence of evidence nor valid schema proves settlement. Missing identity and ambiguous classifications are reviewable, not invented. Conflicting active financial decisions must suppress affected recommendations until resolved.

## Persistence and merge

One new localStorage key paypower.evidence-workspace.v1, never read or delete legacy keys. Full backup is the same workspace format; restore into empty or merge into existing. Evidence and imports are set unions; differing payloads for same decision/import UUID reject the import without overwrite. Revision heads detect competing decisions. All operations stage and validate the entire next workspace before an exclusive Web Locks guarded replacement. Without locking, read/export only. Stale-state mismatch, quota or validation failure leaves previous state unchanged. Browser data eviction remains possible; maintain private independent backups. One-time cutover requires preserved prior workspace backup and inventory of non-email decisions. No backward-compatible import. Storage capacity/performance across realistic growth remains a mandatory hosted acceptance gate.

Structural limits: 5 MiB UTF-8 package/workspace, 20,000 observations, 1,000 coverage entries, 20,000 decisions, 10,000 imports. Browser origin quota is separate and may be lower; never truncate. Event and configuration projections are not stored. Source occurrence and evidence identity remain distinct from derived engine fingerprints. Schema defines shape; runtime enforces DAG, foreign references, exact hashes, timestamps and limits. No production data in source control or CI.

## Financial projection (candidate)
js/evidence-projection.js provides transient engine-shaped state. Its fingerprint field is an event anchor or explicitly associated root; it is not the historical pp-fp-v1 hash. Source conflicts and revision conflicts remain in durable history. Equal normalized monetary facts are possible duplicates and are withheld until explicitly associated or confirmed distinct. Association must have compatible reported facts; cycles, foreign references and incompatible observations block. No invented card ownership: use a unique matching registered suffix or explicit assignment with matching suffix. Known Retail Agent Load, Account Maintenance, POS Purchase and Reissue Card labels map deterministically; POS remains nonfinal. Bill Payment principal/fee requires one exact principal and one configured fee sharing card, processing minute and reported balance, or explicit classification. Acquirer Charges requires a matching positive reissue leg on the same card/time/balance or review. Other descriptions require review. Creation/cancellation/status use issuer notice time from source metadata at second precision; monetary events use issuer GMT processing time. Unassigned order notices remain visible without a financial event. Existing engine policies and calculations are unchanged. Unresolved material issues block actionable recommendations; UI must enforce this gate before release. Manual plans and issuer upcoming snapshots remain distinct from email evidence.

## Runtime integration

The initial release accepts only evidence v1 or workspace v1 JSON/ZIP. Backup import merges, never replaces. Import undo is replaced with explicit reversible exclusion/association decisions: immutable source evidence is not deleted. The old settings snapshot and compatibility exports are retired; Cobalt remains manually reconciled inside the workspace. No clear/reset-old-data control. The new key is isolated logically; old source and namespaces remain available under protected old runtime. Material issues withhold financial recommendations, while Activity exposes source representations, competing revisions, duplicate candidates, raw evidence and explicit review actions. Exact-content cross-mailbox groups can be selected and confirmed in a single reviewed batch; no automatic financial deduplication.
