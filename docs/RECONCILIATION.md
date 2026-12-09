# PayPower reconciliation — living semantics

Scope: v0.6.1; release-pinned model `0.6.1-confidence.1`. This is a human/AI interpretation guide, not a replacement contract, executable specification or issuer policy. For exact release and outstanding gates see [roadmap](roadmap.json) and [validation](validation.md). PayPower is the RWA; no separate consumer or runtime AI dependency.

## 1. Authority and input

- Source facts: [canonical schema](transaction-schema.json), [data contract](data-contract.md) and [fingerprints](fingerprint-spec.md). Preserve original evidence, timestamps/precision, signed integer CAD cents, account and card identities.
- Policy: [financial limits](v060-contracts/financial-limits.json), [velocity rules](bill-pay-velocity-rules.json), [transaction descriptor](v060-contracts/transaction-contract.json) and [reconciliation model](v060-contracts/reconciliation-model.json). Numerical rules and budget thresholds live there, not here.
- Executed behavior: [engine](../js/engine.js), [decisions](../js/decisions.js), [planning](../js/planning.js), [workspace](../js/workspace.js) and [contract mirror](../js/contracts-data.js). If prose and implementation conflict, verify the exact release and escalate material discrepancies; do not silently change rules.
- Normalize records, card/account lineage, explicit resolutions, capture coverage, upcoming inventory and evaluation time. Corrections are reversible overlays over source. Fingerprints identify evidence; last four digits alone do not establish account continuity.
- Evaluate only eligible evidence as of the requested time; source availability time may be unknown. Query coverage is not complete transaction capture. Missing opening history, later evidence and incomplete precision constrain conclusions.
- Account-level velocity and reload usage follow supported lineage; physical card funding remains scoped. Replacement transfers are not fresh external loads. A settled predecessor obligation is not a successor reservation; unresolved ownership may block funding.

## 2. Reconciliation and confidence

Distinguish a creation notice from an actual posted principal, issuer cancellation, fee, plan or observed balance. A notice does not itself debit funds. A balance discrepancy may corroborate a hypothesis, never create a missing record.

The bounded matcher uses exclusive evidence, observed outcomes and timing compatibility; adaptive alignment records stabilization roots and candidate offsets under the model contract. Warm-up or temporal similarity alone is not proof. Reconstruct using current scoped evidence, not a permanent inferred ledger. Automatic classification can reopen when competing evidence arrives.

| Classification | Consequence |
| --- | --- |
| Explicit confirmed/user resolution | Apply validated association or classification; source remains immutable. |
| High-confidence independent posting | Close financial exposure when unique, eligible observed outcome and timing/ownership checks establish it; count the actual posting once. |
| High-confidence isolated outcome group | Full equal-cardinality group of eligible distinct observed outcomes, same card/principal, no competing association or unconsumed alternative. Resolve aggregate exposure without inventing a particular pair order. |
| Independently supported terminal NSF | Conditional terminal classification with high resolution confidence only when bounded insufficient funding and a distinct subsequent funded posting support it, no compatible success or conflicting inventory; retain the inferred attempt velocity until justified expiry. |
| Probable association | Suggest explicit user approval where eligible and exclusive; until approved, retain unresolved exposure. Use existing undo history. |
| Uncertain, partial or contradictory | Preserve unresolved exposure, relevant bounds and provenance; do not assign an arbitrary terminal identity. |

A unique same-card issuer cancellation can close exposure without counting a payment. A high-confidence group is a financial disposition, not proof of individual notice-to-posting identity. Inferred terminal NSF is not an observed issuer rejection; never generate a debit or speculative repeat attempt. Low funds, elapsed time or absence alone cannot close an obligation. A later compatible success can invalidate inference. Exact matching conditions, tolerances and budget fallback are implemented in the engine; consult pinned rules before proposing changes.

## 3. Cash, velocity and forecasts

- Use the latest unambiguous issuer-reported balance and eligible observed monetary evidence. Treat unknown as unknown, never zero. Contradictory same-time balances, unsupported ownership or future-dated actual transactions may prevent a recommendation.
- Keep observed cash, known commitments, possible outstanding principal plus fee, and historical/conditional velocity separate. Do not reserve already settled exposure or count the same actual posting more than once.
- An elapsed but uncaptured schedule can remain `awaiting_capture`, with one unresolved reserve. Freshness alone is informational unless the actual bounds or contradictions prevent a recommendation. A stale inventory may retain exposure; do not treat staleness as proof of absence.
- Independent terminal NSF may remove the cash reservation while retaining one inferred velocity-only attempt until the applicable window expires. No repeated-attempt assumption and no synthetic cash event.
- Forecasts use account evidence and exposure, not raw transactions alone. Existing obligations precede new payments. The solver applies current rolling principal/count limits, timing precision, reload capacity and funding constraints; conditional results remain planning outputs.
- Uncertain attribution, incomplete capture or a real shortfall must remain visible. Conservative and conditional assessments differ; a conditional preview is not a robust guarantee or permission to pay.
- On bounded-work exhaustion or incompatible contracts, retain protected fallback and block unsupported funding. No best-witness closure.
- The [portable adapter](../js/reconciliation.js) is a conservative proposal-shaped diagnostic surface; its output can remain non-actionable and robust availability null even where the RWA presents a conditional recommendation. Do not equate its result contract with full operational acceptance.

## 4. AI audit protocol

1. Establish the exact release, policy/model identity, account scope, evidence cutoff and relevant capture limits.
2. Validate canonical records/fingerprints and deduplicate without discarding distinct observed facts. Keep private source and results outside GitHub/CI.
3. Reproduce the deterministic evaluation through the applicable authorized evidence path; separate observed facts, explicit resolutions, high-confidence inference, probable alternatives and unresolved classification.
4. Audit cash and velocity independently. Trace every claimed closure to evidence, check competing hypotheses, lineage, missing/contradictory records and commitment priority.
5. Explain material changes in reserve, available bounds and recommendation dates; report unknowns, assumptions, and the minimum additional evidence needed. Do not claim calibrated confidence probabilities or issuer confirmation.
6. Propose bounded rule changes only with a reproducible defect or useful outcome, paired positive/negative synthetic cases and explicit authority. Do not write runtime rules, approvals or private records during read-only audit.

## 5. Evidence and limitations

The v0.6.1 [T1–T8 regression specification](../tests/v061-confidence.test.js) exercises aggregate equivalence and false-block correction, reopening on competing evidence, awaiting capture, terminal NSF, cancellation/partial evidence, lineage, approval/undo and backup compatibility, and actual shortfall/commitment/future-date controls. [Hosted run](https://github.com/dotsthewarlock/paypower/actions/runs/48345221762) succeeded. The aggregate synthetic control reduced an unsupported reserve and enabled a modeled recommendation; it does not prove every incomplete account is unblocked or general issuer accuracy.

FIFO, timing tolerance, no-repeat and inferred attempted-velocity premises are model guidance rather than independently verified issuer enforcement. High confidence is not a calibrated probability. Prior proposal G3 findings remain historical, not retroactively accepted; synthetic/hosted acceptance, deployment and private operational acceptance are distinct. No automated payment, provider access or runtime AI. All applicable HOLDs remain.

## 6. Contract provenance

The accepted runtime is [3c71a1c](https://github.com/dotsthewarlock/paypower/commit/3c71a1c0cd5c773947ecdbb50a7d16f00535fa80). The model JSON retains its release-pinned status string; [contract comparison](../js/contracts.js) checks whole objects, so changing status metadata would change runtime identity. Actual acceptance is recorded externally in the roadmap and validation checkpoint.

[Proposal manifest](https://github.com/dotsthewarlock/paypower/blob/2d248a7ebfaeca82c6816567d71b5920e24c69b2/docs/v060-contracts/proposal-manifest.json) and [isolated-resource manifest](v060-contracts/isolated-resource-manifest.json) describe historical proposal resources, not the v0.6.1 distribution. The latter identifies the original tested source and digests; verify there. Preserve their bytes and earlier model/spec files. No regenerated contract or new distribution manifest is implied.
