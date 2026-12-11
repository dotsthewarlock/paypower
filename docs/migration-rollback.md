# v1.0.0 candidate cutover and recovery

Protect source d94a7ad11ca7930fa9794fb1a89af84229aa76cd and Pages 2bdaf62681e9186f3c81e3d9d2ef25ebcfee0430. Clean slate means separate logical namespace, never physical deletion. Owner disposition 2026-12-10: no prior full private workspace/settings export, migration or reconstruction is required for clean-slate cutover. The owner accepts resetting settings and recreating only needed non-email decisions. Source email evidence is reacquired; old browser keys must not be deleted. Preserve prior runtime and historical keys. New evidence is freshly acquired using the evidence contract; manual registration and explicit review recreate only supported decisions. No implicit import of historical canonical state. Exact static rollback, normal PWA waiting and preservation of both namespaces passed hosted synthetic acceptance; actual private backup remains unverified and is no longer a prerequisite; no claim that legacy non-email decisions can be recovered from source emails. Code rollback is not data rollback. Guarded production promotion only after all mandatory gates pass; no forced ref writes over unrelated work. See [checkpoint](v100-checkpoint.md).

Historical recovery records follow.

# Current release recovery — v0.6.1

Use [current release evidence](validation.md) and [roadmap](roadmap.json). The original v0.6.1 source rollback [11530b2](https://github.com/dotsthewarlock/paypower/commit/11530b24b05a0bc59b4b69e5929b166361d99377) restores exact v0.6.0 source tree; the Pages rollback [6e5feea](https://github.com/dotsthewarlock/paypower/commit/6e5feea31236c48424d572ebbe99605060170350) restores exact v0.6.0 static tree. Both parent and target-tree identities were verified. Source documentation successors require a new guarded revert/rollback against the actual expected main head; do not force the old rollback over newer work. Pages rollback is independent and requires explicit authority. For documentation-only recovery, revert the documentation consolidation commit on the then-current expected head, preserving unrelated work; do not change runtime or Pages.

The exact v0.6.1 synthetic acceptance includes v0.6.0 backup compatibility (T7); no new workspace schema or storage migration is introduced by this documentation milestone. Preserve a private full backup and canonical export before any downgrade. Never strip evidence, clear unrelated storage, or mistake code rollback for data rollback. Native operational acceptance remains unverified. Development, R7/R8 and container HOLD apply.

The following earlier recovery records are historical; their release-authority statements apply only to their original milestones.

# Legacy preservation and rollback

The existing Google Apps Script deployment has not been accessed, altered or redeployed. Previous project audit documents seven runtime files reconstructed from V0.1.5c full source and V0.1.5d Evidence.gs patch; 233 prior synthetic assertions are historical audit evidence, not tests run for this candidate. Original source archives remain privately retained.

Raw-byte retrieval was unavailable. Therefore no independent byte-level backup, hash, source parity comparison or legacy backup branch is claimed. The original archives are still referenced, not copied or moved. To complete legacy recovery, the owner can supply the original source archive directly; keep it private and hash/verify before any source-only backup. Exact live source remains unverified. No production script IDs or authentication material in this candidate. Do not upload the legacy archive to the public repo.

The protected RC1 candidate is independent, JSON-first, branch candidate/json-first. RC2 rebuilds the shell and controller while retaining its data model and storage namespace. It intentionally replaces Apps Script runtime, Gmail integration and server persistence with local-only browser storage. Existing private app remains usable in parallel. Import sanitized JSON to the candidate, verify balances, review uncertain links and manually export a private backup. Legacy migration is not a destructive overwrite. Rollback: keep existing deployment, stop using candidate, retain private JSON backup; no live rollback operation is needed. Browser storage has a separate key; a later release must maintain key compatibility or explicitly migrate after backup. No verified production data migration.

## R6 owner-approved disposition
Independent legacy archive verification is explicitly deferred for this parallel release. The earlier limitations remain factual. Preserve exact pre-release main 094fcf55035167c3a27077c36cceacf0709728fa and the untouched legacy deployment. Prepare a guarded rollback restoring the prior main tree if promoted; withdrawing the new Pages deployment is the first-release runtime rollback. Preserve private JSON exports and browser storage. No live migration, legacy code change or source-parity claim.

RC2 uses the approved standard GitHub Pages shared-origin trust model; no migration is required between the same key/schema. Keep private exports before any host change. Do not reset or overwrite unrelated sibling storage.


## v0.3.0 workspace migration and rollback
The new key `paypower.workspace.v2` stores a versioned envelope. If absent, read/normalize RC2 `paypower.jsonfirst.v1` into memory; first successful edit writes v2 only. RC2 bytes are never deleted or changed. Use the existing RC2 key as Web Lock name, compare both raw key snapshots immediately before write, and fail closed on stale or quota error. Without Web Locks the strict cross-tab race guarantee remains unavailable. Do not use both versions concurrently; RC2 changes after v2 creation are not automatically incorporated. Export canonical v1 from RC2 then merge explicitly into v2 if needed; conflicts require review. Full backup restores only v2 after explicit confirmation, never RC2. Export both full backup and effective canonical v1 before rollback; use original RC2 stored data or import canonical v1 into a clean trusted profile, retaining original keys. Canonical v1 export omits profile labels and correction history; full v2 backup is necessary for restoration. No clearing storage or destructive migration. Publication is not authorized; release branch remains unchanged.

## v0.3.7 cancellation-aware compatibility

Additive record-type compatibility is forward only: the new runtime reads existing canonical v1 and workspace v2 records without changing existing fingerprints or keys; pre-v0.3.7 runtimes reject `bill_cancelled`. Before importing cancellation-aware data, preserve a private full v2 backup and canonical export. If rollback becomes necessary, preserve the latest full backup/export separately (including new evidence), and use the compatible pre-import backup in a trusted separate browser profile if the predecessor cannot read the current workspace. Never delete or strip cancellation evidence, clear unrelated storage or assume code rollback undoes data changes. Guarded source/Pages rollback commits and exact identities are recorded in `docs/validation.md`. Restore only the intended protected baseline, never overwrite unrelated work.


## v0.3.8 policy-only compatibility

No change to canonical records, fingerprint identity, workspace keys, schema or manual resolutions. Temporary imported rules are memory-only and never enter backups. v0.3.7 remains compatible with the stored record types. Export a private full backup before rollback; restore exact protected source/Pages trees using the guarded commits in validation.md and expected-head protection. Code rollback is not a data rollback.


## v0.3.9 presentation-only compatibility

No change to model, policy, source records, workspace schema or storage keys. v0.3.8 remains compatible. Use exact guarded source/Pages rollback and expected-head checks in validation.md; export private backups, never clear unrelated storage.
