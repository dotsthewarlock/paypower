# v1.0.0 cutover and recovery

Protect source d94a7ad11ca7930fa9794fb1a89af84229aa76cd and Pages 2bdaf62681e9186f3c81e3d9d2ef25ebcfee0430. Clean slate means separate logical namespace, never physical deletion. Owner disposition 2026-12-10: no prior full private workspace/settings export, migration or reconstruction is required for clean-slate cutover. The owner accepts resetting settings and recreating only needed non-email decisions. Source email evidence is reacquired; old browser keys must not be deleted. Preserve prior runtime and historical keys. New evidence is freshly acquired using the evidence contract; manual registration and explicit review recreate only supported decisions. No implicit import of historical canonical state. Exact static rollback, normal PWA waiting and preservation of both namespaces passed hosted synthetic acceptance; actual private backup remains unverified and is no longer a prerequisite; no claim that legacy non-email decisions can be recovered from source emails. Code rollback is not data rollback. Guarded production promotion only after all mandatory gates pass; no forced ref writes over unrelated work. See [checkpoint](v100-checkpoint.md).


Historical recovery records: [exact archive](https://github.com/dotsthewarlock/paypower/blob/2e4476b7e2374d28ce26730cdd9257fa65a215b3/docs/migration-rollback.md). Source and Pages rollback must be independently guarded against actual current refs. Do not interpret an old recovery command or approval as present authority. No data rollback or historical storage deletion.

## Historical v1.0.0 recovery references

Accepted source 567cb289545d4945ca2d38fca9f5fd4f9647b6bd; accepted Pages 562629391484d52e4ff65f63633f30b3c4c48a22. Exact previous source tree 767e232818fffcff59e15bb02c5867c01bf9d401 and Pages tree 4b8b7f33ebc4047e584f1ac49e51689b934b08ac. Source recovery branch [rollback/paypower-v100-foundation-source](https://github.com/dotsthewarlock/paypower/tree/rollback/paypower-v100-foundation-source); Pages recovery commit [48f4d31](https://github.com/dotsthewarlock/paypower/commit/48f4d31efbcf0f4ca6d6e49314bce27dcb5b49fe). Reverify the rollback parent against actual current ref (including documentation successors) and exact target tree before any separately authorized guarded rollback. If head advanced, prepare a new forward rollback commit; never force over unrelated changes. Older runtime cannot read v1 workspace; both namespaces remain intact. Public verification and current release identities are in checkpoint/roadmap.

## Historical v1.0.1 recovery

The [v1.0.1 checkpoint](v101-checkpoint.md) owns exact historical recovery references. Restore the v1.0.0 protected source and Pages trees with separately authorized expected-head forward recovery commits. Both versions share the existing evidence workspace contract; code rollback is not decision or data rollback. Preserve old namespaces, native waiting, and private backups.

## Historical v1.0.2 recovery

The [v1.0.2 checkpoint](v102-checkpoint.md) owns exact recovery identities and constraints. Source and Pages restore the protected v1.0.1 trees by separately authorized expected-head forward recovery. The workspace format and key are unchanged; original evidence and explicit decisions remain intact. Code rollback does not undo workspace decisions. Do not clear site data.

## Historical v1.0.3 recovery

The [v1.0.3 checkpoint](v103-checkpoint.md) owns exact recovery identities and constraints. Source and Pages restore the protected v1.0.2 trees by separately authorized expected-head forward recovery. Workspace format and key unchanged; original evidence and explicit decisions remain intact. Code rollback does not undo workspace decisions. Do not clear site data.

## Historical v1.0.4 recovery

The [v1.0.4 checkpoint](v104-checkpoint.md) owns exact recovery identities and constraints. Source and Pages restore protected v1.0.3 trees by separately authorized expected-head forward recovery. Workspace format and key unchanged; original evidence and explicit decisions remain intact. Code rollback does not undo workspace decisions. Do not clear site data.

## Current v1.0.5 recovery

The [v1.0.5 checkpoint](v105-checkpoint.md) owns exact recovery identities and constraints. Source and Pages restore protected v1.0.4 trees by separately authorized expected-head forward recovery. Workspace format and key unchanged; original evidence, acquisition history and explicit decisions remain intact. Code rollback does not undo workspace decisions. Do not clear site data.
