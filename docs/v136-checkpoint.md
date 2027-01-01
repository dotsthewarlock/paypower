# v1.3.6 · Controlled PWA updates

Unpublished candidate/v136-updates from [v1.3.5](v135-checkpoint.md) b18f136efe832c4d6b5eabfa4a001026b7400abf, hosted baseline 53076307010. The authoritative candidate is the branch head matching the successful v136-updates.yml push and runtime manifest. No deployment authority.

## Update contract

- R1–R2 / U01–04. Check update discovers replacements. Apply update requires an installed compatible worker, a verified current controller and a complete hash-checked replacement. Explicit action only.
- R3–R4 / U05–11. The waiting worker asks scoped windows, including uncontrolled ones, to freeze edits. Each controlled app must acknowledge. Reject drafts, transient checks, temporary rules, custom scenarios, imports, stale or uninitialized state and storage errors. No workspace data in messages. Recheck window membership and worker identity just before activation.
- R5–R6 / U12–14. Release locks on rejection. Only prepared windows reload after the matching controller takes over. Keep the immediate prior cache through a coordinated transition. Older owned caches retire on a later successful activation. Natural waiting remains available. No automatic client claim, storage change or upstream modification.

## Evidence and recovery

G1–G6 require protected diffs, regression and hosted browser results for the exact SHA. tests/controlled_fixture.py uses a different synthetic predecessor built with the same protocol. browser_v100_pwa.py covers offline storage and rollback to the protected v1.2.1 Pages tree. Retain the verified v1.3.5 preview artifact 18375533054 and Worker 02c29672-0163-4890-8166-ac9459bc7376. Production main 4a5609ed3df9af0127aa26d1253c6d7e6ae56027 and Pages eb8c5eca2af44c240f22bdc70634c0b26155ba94 remain unchanged.

G7 held. First migration from v1.3.5 and legacy rollback require finishing work, closing PayPower windows and reopening normally. For a later compatible pair verify Android browser and installed app coordination after separate preview approval. If controller confirmation is lost, writes stay blocked until reopening online. Never clear private site data. Publication, acquisition, companion and container security remain held.
