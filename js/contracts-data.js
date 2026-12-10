// Generated from docs/v060-contracts/{financial-limits,reconciliation-model}.json; do not edit independently.
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v)}return v};
export const FINANCIAL_LIMITS=freeze({
  "schema_version": "1.0.0",
  "contract_id": "paypower.financial_limits",
  "revision": "1.0.0-proposal.1",
  "status": "proposed_unimplemented_unvalidated",
  "currency": "CAD",
  "money_unit": "integer_cents",
  "timezone": "America/Toronto",
  "sources": {
    "commit": "79050b781ed9c8e30cce3f86c33c52c372d05f94",
    "policy": "https://github.com/dotsthewarlock/paypower/blob/79050b781ed9c8e30cce3f86c33c52c372d05f94/docs/bill-pay-velocity-rules.json",
    "decisions": "https://github.com/dotsthewarlock/paypower/blob/79050b781ed9c8e30cce3f86c33c52c372d05f94/js/decisions.js",
    "planning": "https://github.com/dotsthewarlock/paypower/blob/79050b781ed9c8e30cce3f86c33c52c372d05f94/js/planning.js",
    "settings": "https://github.com/dotsthewarlock/paypower/blob/79050b781ed9c8e30cce3f86c33c52c372d05f94/js/settings.js",
    "issuer_sources": [
      "https://paypower.ca/terms/reloaddigital",
      "https://paypower.ca/fees",
      "https://paypower.ca/faq/reloaddigital"
    ],
    "note": "Consolidation of existing repository behavior, no fresh issuer verification."
  },
  "bill_pay": {
    "scope": "logical_account_conservative_across_reissues",
    "scope_status": "conservative_not_issuer_verified",
    "enforcement_basis": "actual_processing_at",
    "enforcement_status": "working_hypothesis_not_issuer_verified",
    "windows": [
      {
        "duration_hours": 24,
        "principal_limit_cents": 100000,
        "count_limit": 5,
        "date_only_offset_days": 2
      },
      {
        "duration_hours": 168,
        "principal_limit_cents": 250000,
        "count_limit": 10,
        "date_only_offset_days": 8
      },
      {
        "duration_hours": 720,
        "principal_limit_cents": 500000,
        "count_limit": 15,
        "date_only_offset_days": 31
      }
    ],
    "fee_cents": 195,
    "fee_excluded_from_velocity": "working_assumption",
    "known_timestamp_buffer_seconds": 0,
    "minute_precision": "recorded minute boundary",
    "date_only_expiry": "max(elapsed upper bound plus precision adjustment, Toronto calendar offset)",
    "preferred_payment_principal_cents": 100000,
    "operational_weekly_target_cents": 200000,
    "operational_target_is_hard_limit": false,
    "payee_receipt_is_separate_from_debit": true
  },
  "reload": {
    "scope": "logical_account_across_reissues",
    "rolling": {
      "principal_limit_cents": 1000000,
      "duration_days": 30,
      "operational_buffer_seconds": 86400,
      "date_only_offset_days": 31,
      "expiry_semantics": "max(interval.hi + 30 elapsed days + 86400 seconds + date-only 1ms adjustment, Toronto local midnight on date label +31 days if date-only)",
      "setting": "rolling",
      "default_enabled": true
    },
    "calendar_month": {
      "principal_limit_cents": 1000000,
      "boundary": "Toronto calendar month",
      "setting": "calendar",
      "default_enabled": true
    },
    "daily_combined_limit_cents": 1000000,
    "daily_boundary": "Toronto calendar day working assumption",
    "maximum_balance_cents": 1000000,
    "minimum_load_cents": 2000,
    "standard_planning_unit_cents": 50000,
    "methods_fee_cents": {
      "in_store": 695,
      "online_credit": 495,
      "online_debit": 395,
      "interac": 100,
      "direct_deposit": 0
    },
    "online_max_conflict": "fee table 50000 versus agreement 100000; retain 50000 conservative",
    "fee_outside_card": "working estimate, not verified",
    "method_timing": "Load confirmed before modeled payment; 50000 unit for all methods, not maximum for Interac/direct deposit; no issuer approval inferred.",
    "primary_card": "Only primary card can be loaded; current-card selection is user planning metadata, not issuer evidence of primary status.",
    "uncertain_reloads": "include conservatively; preserve physical balance/headroom checks"
  },
  "compatibility": "Keep existing v1.3.0 policy/API semantics and settings; no changed limits, buffers, scope or precision. Do not treat this proposed consolidation as verified issuer policy."
});
export const ADAPTIVE_MODEL=freeze({
  "schema_version": "1.0.0",
  "artifact_type": "reconciliation_model_contract",
  "model_id": "paypower.reconciliation.adaptive_fifo",
  "model_revision": "0.6.1-confidence.1",
  "status": "confidence_candidate_pending_acceptance",
  "owner": "PayPower",
  "consumer": "PayPower RWA (same application)",
  "supersedes_model_for_new_development": "paypower.reconciliation.adaptive_fifo@0.6.0-p5-adoption.1",
  "baseline": {
    "source": "2b00c96a4a1f09007bded7b7ccb8dc116d72c3c8",
    "main": "79050b781ed9c8e30cce3f86c33c52c372d05f94",
    "pages": "47532b4672adf4912d858f6dcdb92c55fca97d55",
    "acceptance_run": 48219076664,
    "canonical_library": "621d387f354d6b855c582a4f3bf23513dcd70baf",
    "policy_id": "paypower.bill_pay.velocity",
    "policy_schema_version": "1.3.0",
    "proof_commit": "a51a8cfff22517a4238eee4c98af7d2eee1ed532",
    "proof_run": 48223905138,
    "proof_checkpoint": "8b87b775f65f27840a80bf0f45b8f7a00b06e5d3"
  },
  "contract": {
    "pure_derived_model": true,
    "currency": "CAD",
    "money_unit": "integer_cents",
    "timezone": "America/Toronto",
    "source_schema": "existing canonical transaction schema 1.0.0; workspace remains unchanged",
    "input_fields": [
      "canonical_records",
      "cards_and_lineage",
      "coverage_intervals",
      "explicit_resolutions",
      "verified_upcoming_snapshots",
      "evaluation_as_of",
      "policy_identity",
      "model_identity"
    ],
    "optional_inputs": [
      "evidence_availability_timestamps_if_existing"
    ],
    "required_input_semantics": "Use existing normalized records and fingerprints; preserve timestamp precision, identity, ownership, corrections and evidence cutoff. Missing required semantics are unknown, not zero. No persisted evidence mutation.",
    "limits_reference": {
      "id": "paypower.financial_limits",
      "revision": "1.0.0-proposal.1",
      "sha256": "7b35f8aabc3ed49c562f04a27532918d1cf1fff8823931cf819293302042ebd9"
    },
    "transaction_reference": "transaction-contract.json",
    "engine_interface": "createAccountEvaluation(state,asOf).evidence(account,tier), shared by PayPower views; compatibility reconcile() is a diagnostic projection",
    "engine_constraints": [
      "pure",
      "no DOM/storage/network",
      "explicit as-of",
      "no evidence mutation",
      "reuse pure balance/velocity/funding primitives",
      "One reconstruction per account and explicit evaluation snapshot; no separate consumer"
    ]
  },
  "policy_preserved": {
    "limits_contract_id": "paypower.financial_limits",
    "limits_revision": "1.0.0-proposal.1",
    "limits_sha256": "7b35f8aabc3ed49c562f04a27532918d1cf1fff8823931cf819293302042ebd9",
    "limits_file": "financial-limits.json",
    "legacy_policy_version": "1.3.0",
    "processing_envelope_local": {
      "earliest": "00:30",
      "latest": "05:40",
      "status": "empirical_not_guaranteed"
    },
    "scheduled_trigger_local": "00:00",
    "nsf_velocity_retention": "existing inferred_trigger provisional attempt scenario",
    "scope": "logical account velocity; card-specific cash; FIFO per evidenced queue",
    "policy_source": "https://github.com/dotsthewarlock/paypower/blob/79050b781ed9c8e30cce3f86c33c52c372d05f94/docs/bill-pay-velocity-rules.json",
    "note": "All monetary/velocity limits derive from exact pinned limits contract; no duplicate numeric authority."
  },
  "inference": {
    "warmup_days": 35,
    "warmup_basis": "elapsed days from earliest usable continuous account segment; missing coverage reopens uncertainty",
    "fifo": "primary_preference_not_authoritative",
    "calendar_day_tolerance": 2,
    "scheduled_position_tolerance": 1,
    "tolerance_mode": "OR for candidate discovery; high confidence requires every independently known dimension consistent, or an independently evidenced explanation of the exception. Unknown dimension cannot alone corroborate.",
    "position_reference": "fixed anchored eligible scheduled order, excluding independently evidenced bypasses; never a previous tentative permutation",
    "budget": {
      "ambiguous_members_per_component": 128,
      "simultaneous_states": 4096,
      "transition_evaluations_per_account": 100000
    },
    "confidence": [
      "observed_explicit",
      "high_confidence_inferred",
      "aggregate_terminal",
      "conditional",
      "unresolved",
      "contradictory"
    ],
    "dispositions": [
      "posted",
      "cancelled",
      "nsf_terminal",
      "aggregate_terminal",
      "waiting",
      "ready",
      "terminal_classification_uncertain",
      "unresolved",
      "contradictory"
    ],
    "stabilization": {
      "consecutive_high_confidence_successes": 6,
      "status": "proposed heuristic, not financial proof",
      "scope": "same evidenced scheduled queue and continuous segment",
      "count_only": "distinct independently corroborated exclusive successful scheduled notice-to-observed-posting pairs",
      "not_counted": [
        "immediate payments",
        "cancellations",
        "NSF",
        "aggregate-only identities",
        "duplicates",
        "predictions"
      ],
      "reset_on": [
        "unresolved intervening scheduled obligation",
        "contradiction",
        "coverage gap"
      ],
      "accounted_non_success": "does not itself reset run if no unresolved scheduled success remains",
      "warmup_and_coverage": "may stabilize provisionally; no opening-state or coverage clearance by count alone",
      "single_anchor": "independent local anchors allowed before six"
    }
  },
  "modules": [
    {
      "id": "M1",
      "name": "evidence_and_candidate_matching",
      "responsibilities": [
        "normalize immutable observations",
        "partition evidenced queues",
        "rank exact/manual then anchored FIFO then tolerated deviations"
      ],
      "rules": [
        {
          "id": "M1.1",
          "kind": "hard",
          "rule": "Exact principal, supported ownership, feasible chronology and exclusive outcome consumption; actual observations override model predictions. Fees are separate; no amount tolerance."
        },
        {
          "id": "M1.2",
          "kind": "heuristic",
          "rule": "Prefer eligible creation order after explicit schedule release; immediate payments outside FIFO still consume velocity. Independently evidenced bypasses and ties do not create order evidence."
        },
        {
          "id": "M1.3",
          "kind": "heuristic",
          "rule": "Date offset <=2 Toronto calendar days OR ordinal displacement <=1 eligible scheduled position admits a candidate. Both known dimensions must be consistent for inferred closure absent a separately corroborated explanation. Neither tolerance rules out material alternative histories."
        },
        {
          "id": "M1.4",
          "kind": "hard",
          "rule": "No cumulative displacement: compare each assignment to fixed anchored ordering and baseline prediction, not previous tentative match. Stable fingerprint ordering is not evidence."
        }
      ]
    },
    {
      "id": "M2",
      "name": "anchored_backtest",
      "responsibilities": [
        "opening-state uncertainty",
        "24/168/720-hour replay",
        "independently corroborated anchors"
      ],
      "rules": [
        {
          "id": "M2.1",
          "kind": "hard",
          "rule": "Retain unknown opening velocity and obligations; 35-day warm-up suppresses unsupported timing conclusions, not actual observations. No queue expiry by age. Coverage gap resets applicable confidence."
        },
        {
          "id": "M2.2",
          "kind": "hard",
          "rule": "Compute earliest feasible scheduled processing from actual prior debits, evidenced obligations, existing principal/count limits and Toronto precision. Forecasts never become observed debits."
        },
        {
          "id": "M2.3",
          "kind": "hard",
          "rule": "Actual confirmed posting and cash observations independently anchor financial history, irrespective of schedules. Verified explicit association without a schedule is an independent local root; unknown scheduled status cannot increase scheduled streak. No prediction as evidence."
        },
        {
          "id": "M2.4",
          "kind": "hard",
          "rule": "Recalculate downstream forecasts using actual anchor times; no circular corroboration. As-of replay must exclude future records, corrections, inventory and coverage; where availability metadata absent disclose inability to reconstruct exact historical knowledge."
        },
        {
          "id": "M2.5",
          "kind": "heuristic",
          "rule": "Six consecutive independently corroborated distinct successful scheduled matches in same queue/continuous segment stabilize alignment, not completeness. Count no predictions/duplicates/immediate/NSF/cancellation/aggregate-only identities; reset on unresolved intervening obligations, gaps or contradictions. Local anchors allowed earlier. Root each derived result in independent evidence; validate through next independent boundary."
        }
      ]
    },
    {
      "id": "M3",
      "name": "terminal_closure_and_risk",
      "responsibilities": [
        "high-confidence inferred resolution",
        "Terminal NSF and classification uncertainty",
        "aggregate closure",
        "financial evidence tiers"
      ],
      "rules": [
        {
          "id": "M3.1",
          "kind": "hard",
          "rule": "High confidence is deterministic model-conditioned financial closure, not issuer confirmation or calibrated probability. Same-card confirmed unique posting within 24 hours or compatible exact reported schedule, no material competing notice/outcome; no warm-up veto for independent evidence. Preserve chronological and capacity constraints."
        },
        {
          "id": "M3.2",
          "kind": "hard",
          "rule": "Validate segment for skipped obligations, crossing beyond fixed tolerance, duplicate outcomes, cash contradictions and downstream mismatch. High confidence alone does not authorize financial reserve release if material alternatives remain."
        },
        {
          "id": "M3.3",
          "kind": "hard",
          "rule": "Terminal NSF/no automatic retry. High-confidence model closure requires elapsed captured inferred window, fee-inclusive insufficient cash across independently bracketed observed transitions and distinct later locally funded successful posting, without credible competing outcome or contradictory upcoming evidence. Opening warm-up and unrelated later gaps are not vetoes for independent local evidence. No debit invented. Retain one inferred principal/count attempt through normal expiry only; uncertain classification retains one live alternative. Issuer premises unverified."
        },
        {
          "id": "M3.4",
          "kind": "hard",
          "rule": "Full isolated equal-cardinality observed same-card exact-principal outcome groups are high-confidence financial closure when all complete supported assignments consume the same distinct outcomes. No fabricated individual identities. Partial, competing, unbounded and unsupported associations retain financial uncertainty; count observed postings once."
        },
        {
          "id": "M3.5",
          "kind": "hard",
          "rule": "Operational bounds include confirmed and high-confidence derived closure under the stated model. Probable/uncertain alternatives retain material distinct exposure. Conditional preferred attribution remains separately labeled and not confirmed. Stale observation alone is informational with bounded cash and velocity retained; actual contradictions, insufficient funding, unknown required facts and exceeded limits block affected action. No issuer guarantee."
        },
        {
          "id": "M3.6",
          "kind": "hard",
          "rule": "Retain historical rejected-attempt timing proof in immutable history and isolated diagnostic tests only; no active earlier-date preview or robust narrowing based on it."
        }
      ]
    },
    {
      "id": "M4",
      "name": "bounded_segment_replay",
      "responsibilities": [
        "deterministic replay",
        "invalidate affected anchors",
        "decision projection"
      ],
      "rules": [
        {
          "id": "M4.1",
          "kind": "hard",
          "rule": "One deterministic indexed account reconstruction and shared projections. Derived confidence and rationale recomputed on every new evidence snapshot. Probable unique suggested matches may be explicitly approved through the existing reversible user-resolution log. Never persist automatic inference as issuer confirmation; no partial closure on exhausted budget."
        },
        {
          "id": "M4.2",
          "kind": "hard",
          "rule": "Validate to next independent anchor or closed terminal boundary. On contradictory or late evidence invalidate dependent anchors and expand to adjacent independently supported boundaries; replay account if necessary. No circular dependency or cumulative drift."
        },
        {
          "id": "M4.3",
          "kind": "hard",
          "rule": "Budget exhaustion, contradictory/no feasible state or unknown required semantics uses v0.5.1 conservative fallback for affected scope; no partial best-witness release. Preserve exact authoritative assignments."
        },
        {
          "id": "M4.4",
          "kind": "hard",
          "rule": "Compute robust available cash as minimum physical lower less distinct outstanding principal+fees across admissible histories; null if blocked/unbounded. Check every applicable window for principal AND count over candidate precision interval. Keep physical headroom and funding deadlines. Historical-only intervals expire from evidence boundary, not creation age; unresolved live obligations retain cash and timing uncertainty."
        },
        {
          "id": "M4.5",
          "kind": "hard",
          "rule": "Sorted sweep and queue cursor with existing rolling-window primitives; branch only for local material alternatives; no general runtime solver. Preserve all existing work caps and no partial release on exhaustion."
        }
      ]
    },
    {
      "id": "M5",
      "name": "conformance_and_application_acceptance",
      "responsibilities": [
        "independent oracle",
        "same-evidence comparative truth and utility",
        "integrated RWA acceptance"
      ],
      "rules": [
        {
          "id": "M5.1",
          "kind": "acceptance",
          "rule": "Independent small-history exhaustive oracle enumerates viable histories including out-of-tolerance alternatives; compute allocations, reserve bounds, rolling usage and earliest eligible fundable recommendation without production helpers."
        },
        {
          "id": "M5.2",
          "kind": "acceptance",
          "rule": "R1-R8/T1-T8: demonstrate fewer false reserves and unnecessary blockers against exact v0.6.0, independent supported group/unique/NSF closure and true-negative controls, proportional freshness, approval/undo, replacement and account isolation, protected commitments and all financial limits; integrated matched hosted RWA acceptance."
        },
        {
          "id": "M5.3",
          "kind": "acceptance",
          "rule": "Validate internal derived state and direct RWA presentation, canonical import/export and immutable facts; unknown required semantics fail closed. No separate consumer adoption gate."
        },
        {
          "id": "M5.4",
          "kind": "acceptance",
          "rule": "Exact transaction and limits identity, versioned model and parity; no duplicated numerical authority. PayPower is the RWA. No separate consumer or adoption milestone."
        }
      ]
    }
  ],
  "result_contract": {
    "required_fields": [
      "schema_version",
      "model_id",
      "model_revision",
      "policy_identity",
      "evidence_digest",
      "account_scope",
      "card_scope",
      "as_of",
      "coverage_scope",
      "evidence_tier",
      "dispositions",
      "anchors",
      "aggregate_groups",
      "balance_lower_cents",
      "balance_upper_cents",
      "known_reserve_cents",
      "possible_reserve_upper_cents",
      "conditional_reserve_cents",
      "robust_available_cents",
      "conditional_available_cents",
      "velocity_windows",
      "recommendation",
      "assumptions",
      "binding_reasons",
      "next_evidence_action",
      "fallback",
      "work_counters",
      "limits_identity",
      "stabilization",
      "segment_bounds",
      "invalidations",
      "proof_scope"
    ],
    "disposition_fields": [
      "notice_fingerprint",
      "disposition",
      "confidence",
      "outcome_fingerprints",
      "evidence_refs",
      "anchor_ids",
      "date_offset_days",
      "position_offset",
      "model_conditioned",
      "reason_codes"
    ],
    "anchor_fields": [
      "anchor_id",
      "root_evidence_refs",
      "dependency_anchor_ids",
      "queue_scope",
      "observed_interval",
      "predicted_interval",
      "confidence",
      "notice_outcome_pairs",
      "limits_identity",
      "coverage_scope",
      "evaluation_as_of"
    ],
    "window_fields": [
      "hours",
      "principal_upper_cents",
      "count_upper",
      "principal_limit_cents",
      "count_limit",
      "evidence_tier",
      "release_at_if_justified"
    ],
    "recommendation_fields": [
      "at",
      "amount_cents",
      "fee_cents",
      "funded",
      "loads",
      "window_bounds",
      "evidence_tier",
      "prerequisites",
      "reason_codes"
    ],
    "fallback_fields": [
      "active",
      "reason_codes",
      "affected_scope",
      "retained_baseline_policy"
    ],
    "null_semantics": "Unknown or blocked, distinct from known zero. Conditional results never overwrite robust outputs.",
    "reason_codes": [
      "incomplete_evidence",
      "ownership_conflict",
      "unknown_opening_queue",
      "unallocated_outcome",
      "anchor_conflict",
      "out_of_tolerance",
      "cascade_detected",
      "terminal_classification_uncertain",
      "nsf_evidence_insufficient",
      "balance_discontinuity",
      "budget_exhausted",
      "no_feasible_history",
      "policy_mismatch",
      "funding_shortfall",
      "velocity_limit",
      "stale_inventory"
    ],
    "stabilization_fields": [
      "queue_scope",
      "consecutive_count",
      "threshold",
      "status",
      "root_evidence_refs",
      "notice_outcome_pairs",
      "segment_bounds",
      "reset_reason"
    ]
  },
  "conformance_cases": [
    {
      "id": "F1",
      "case": "original-shaped incomplete five/four/three with gap",
      "expected": {
        "possible_reserve_cents": 500975,
        "conditional_reserve_cents": 100195,
        "reported_balance_cents": 103600,
        "shortfall_cents": 397375,
        "recommendation_at": null
      },
      "assertion": "Retain block absent independent narrowing evidence."
    },
    {
      "id": "F2",
      "case": "exact FIFO; tolerated +/-2 Toronto calendar days or +/-1 ordinal; +/-3 or +/-2 with conflict; tied timestamps",
      "assertion": "Resolve only corroborated non-cascading terminal matches; retain alternatives when material. Actual debit counted once."
    },
    {
      "id": "F3",
      "case": "opening 34/35/36 days, independent later anchor, missing coverage, late/backdated observations",
      "assertion": "No warm-up fabricated events; invalidate only dependent segment; preserve as-of boundaries."
    },
    {
      "id": "F4",
      "case": "terminal NSF, alternate success, low creation only, intervening credit, uncertain terminal classification",
      "assertion": "Reserve remains when terminal failure not established; keep provisional attempt usage; no debit."
    },
    {
      "id": "F5",
      "case": "aggregate terminal versus ambiguous live residual, adjacent transposition and cumulative swaps, circular anchors, ownership and duplicate imports",
      "assertion": "Aggregate closure only when financial outcomes invariant; no arbitrary persisted identity; no drift."
    },
    {
      "id": "F6",
      "case": "same-evidence actual recommendation, snapshot expiry, 24/168/720 boundaries, DST, funding, dense overflow",
      "assertion": "Independent oracle agrees; safe >=24h material improvement or false-block closure; otherwise defer."
    },
    {
      "id": "F7",
      "case": "5/6/7 consecutive, interrupted, duplicate, six small before warm-up",
      "assertion": "No completeness or reserve release by count alone; independent root and reset behavior."
    },
    {
      "id": "F8",
      "case": "Local realignment, +/-2/3 days, +/-1/2 positions, downstream contradiction",
      "assertion": "No drift, circular corroboration or future leakage."
    },
    {
      "id": "F9",
      "case": "Limits parity: exact rolling and calendar reload, +1d buffer, DST, toggles, fee and balance",
      "assertion": "Unchanged policy values and decisions."
    },
    {
      "id": "F10",
      "case": "Portable input/model/limits identity, adapters and fixtures",
      "assertion": "Exact compatible semantics and fail closed on unsupported revisions."
    },
    {
      "id": "F11",
      "case": "Historical proof: rejected-attempt velocity, contradiction, empty/stale/nonempty inventory, cap",
      "assertion": "Retain robust conservative bounds where material alternatives remain; no cash reduction."
    }
  ],
  "distribution": {
    "application": "PayPower RWA",
    "runtime": "release-pinned static mirror",
    "publication": "separate explicit authority and G1-G6 required",
    "historical_artifacts": "immutable prior checkpoints retained; no new consumer package"
  },
  "limitations": [
    "FIFO, stabilization and timing tolerance are model guidance, not issuer guarantees.",
    "User-directed no-repeat and attempted-velocity premises are not independently verified issuer policy.",
    "Historical G3 timing proof remains conditional only, not a current acceptance claim.",
    "No private operational acceptance claim; synthetic acceptance and production publication are separate.",
    "High confidence is a model classification, not calibrated probability, exhaustive query evidence, or issuer confirmation."
  ],
  "confidence_policy": {
    "revision": "0.6.1-confidence.1",
    "automatic": [
      "independent_unique_observed_posting",
      "isolated_equal_cardinality_outcomes",
      "independently_supported_terminal_nsf"
    ],
    "approval": "probable suggested match; explicit user resolution with existing undo history",
    "unknown": "retain distinct live exposure and bounded velocity; no age-only closure",
    "freshness": "informational unless actual financial bounds or contradictions prevent recommendation",
    "provenance": "derived current evidence references and rationale; manual changes stored in existing workspace format"
  }
});

export const FORWARD_MODEL=freeze({
  "schema_version": "1.0.0",
  "model_id": "paypower.forward_planning",
  "model_revision": "0.7.0-forward.2",
  "status": "isolated_candidate_pending_acceptance",
  "authority": "owner_confirmed_operating_premises_not_independent_issuer_verification",
  "premises": {
    "terminal_nsf": true,
    "automatic_retry": false,
    "issuer_hold_after_terminal": false,
    "failed_attempt_velocity": "unknown_separate_bounded_sensitivity"
  },
  "timing": {
    "preferred_overnight_local": "01:35",
    "marker_minute": 35,
    "processing_envelope": "protected_policy",
    "projection_horizon": "protected_policy",
    "historical_terminal": "modeled_interval_ended_at_or_before_account_evidence_cutoff_unless_contrary_observation",
    "unknown_timing": "bounded_planning_review_no_invented_terminal_event",
    "balance_checkpoint": "only_authoritative_monetary_checkpoint_subsumes_prior_possible_debit; equal_or_overlapping_precision_retains_cash_sensitivity"
  },
  "precedence": [
    "confirmed_postings_and_balances",
    "explicit_resolutions",
    "verified_upcoming_inventory",
    "immediate_and_same_overnight_observed_anchors",
    "forward_queue_projection"
  ],
  "cash": "observed_balance_with_post_checkpoint_possible_debit_bounds; separate_live_and_post_cutoff_planning_allocations; no_historical_issuer_hold",
  "velocity": "confirmed_principal_and_count_plus_live_commitments; possible_terminal_attempts_separate",
  "budget": {
    "transition_evaluations_per_account": 100000
  },
  "legacy": "v0.6.1 reconciliation retained only as explicit historical diagnostic/compatibility API"
});

export const PROSPECTIVE_MODEL=freeze({
  "schema_version": "1.0.0",
  "model_id": "paypower.prospective_execution",
  "model_revision": "0.8.1-prospective.1",
  "authority": "owner_confirmed_operating_premises_not_issuer_verification",
  "premises": {
    "terminal_nsf": true,
    "automatic_retry": false,
    "issuer_hold_after_terminal": false,
    "modeled_attempt_consumes_velocity": true,
    "elapsed_cash": "successful_full_debit_if_funded_else_modeled_terminal_failure"
  },
  "scope": {
    "identity": "logical_account_id",
    "cash": "selected_physical_card",
    "unscoped_coverage": "diagnostic_only",
    "cross_account_context": "reject",
    "shared_cobalt": "downstream_only"
  },
  "timing": {
    "preferred_overnight_local": "01:35",
    "processing_envelope": "protected_policy",
    "expiry": "original_modeled_interval_never_evaluation_time",
    "deadline": "prior_to_scheduled_trigger",
    "overlap": "retain_conservative_bounds"
  },
  "precedence": [
    "confirmed_postings_and_balances",
    "explicit_resolutions",
    "verified_upcoming_inventory",
    "bounded_modeled_schedule"
  ],
  "output": "one_account_scoped_funded_prefix_with_limit_only_tail_separately_labeled",
  "funding": "fungible_physical_card_pool_with_independent_cumulative_liquidity_checkpoints",
  "budget": {
    "transition_evaluations_per_account": 100000
  },
  "compatibility": "v0.7.0-forward.2 and earlier adapters explicit legacy diagnostics only"
});
