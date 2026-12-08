// Generated from docs/bill-pay-velocity-rules.json; do not edit independently.
export default {
  "schema_version": "1.3.0",
  "policy_id": "paypower.bill_pay.velocity",
  "verified_on": "2026-12-04",
  "currency": "CAD",
  "amount_unit": "cents",
  "timezone": "America/Toronto",
  "sources": [
    "https://paypower.ca/terms/reloaddigital",
    "https://paypower.ca/fees",
    "https://paypower.ca/faq/reloaddigital"
  ],
  "scope": "logical_account_conservative_across_reissues",
  "scope_status": "conservative_not_issuer_verified",
  "enforcement_basis": "actual_processing_at",
  "enforcement_status": "working_hypothesis_not_issuer_verified",
  "windows": [
    {
      "duration_hours": 24,
      "principal_limit": 100000,
      "count_limit": 5,
      "date_only_offset_days": 2
    },
    {
      "duration_hours": 168,
      "principal_limit": 250000,
      "count_limit": 10,
      "date_only_offset_days": 8
    },
    {
      "duration_hours": 720,
      "principal_limit": 500000,
      "count_limit": 15,
      "date_only_offset_days": 31
    }
  ],
  "bill_payment_fee_cents": 195,
  "fee_excluded_from_velocity": "working_assumption",
  "preferred_payment_principal": 100000,
  "operational_weekly_principal_target": 200000,
  "operational_target_is_hard_limit": false,
  "known_timestamp_buffer_seconds": 0,
  "date_only_policy": "local_calendar_offset_then_check_range",
  "pending_policy": "reserve_unknown_or_known_commitments; unknown range prevents confident scheduling",
  "double_buffer": false,
  "payee_receipt_is_separate_from_debit": true,
  "timestamp_precision_policy": "Recorded-minute operational boundary (user-confirmed); seconds use recorded second. Date-only retains conservative Toronto calendar fallback and elapsed upper bound. No additional Bill Pay delay. Original evidence precision retained.",
  "reload_planning": {
    "standard_unit_cents": 50000,
    "maximum_balance_cents": 1000000,
    "daily_combined_limit_cents": 1000000,
    "methods": {
      "in_store": 695,
      "online_credit": 495,
      "online_debit": 395,
      "interac": 100,
      "direct_deposit": 0
    },
    "online_max_conflict": "fee table 50000 versus agreement 100000; retain 50000 conservative",
    "fee_outside_card": "working estimate, not verified",
    "daily_boundary": "Toronto calendar day working assumption; actual enforcement unverified",
    "sources": [
      "https://paypower.ca/fees",
      "https://paypower.ca/terms/reloaddigital"
    ],
    "method_timing": "Load confirmed before modeled payment; $500 unit for all methods, not maximum for Interac/direct deposit; no issuer approval inferred.",
    "primary_card": "Only the primary card can be loaded; current-card selection is user planning metadata, not issuer evidence of primary status.",
    "minimum_load_cents": 2000,
    "known_timestamp_buffer_seconds": 86400
  },
  "scheduled_trigger": {
    "timezone": "America/Toronto",
    "local_time": "00:00",
    "status": "user-confirmed planning assumption, not independently issuer verified",
    "actual_posting": "actual issuer debit timestamp remains authoritative",
    "historical_overnight_cohort": {
      "count": 40,
      "median_local": "01:35",
      "at_minute_35": 38,
      "classification": "inferred overnight posting; not confirmed scheduled cohort"
    },
    "processing_envelope": {
      "earliest": "00:30",
      "latest": "05:40",
      "status": "empirical planning assumption; not guaranteed issuer window"
    }
  },
  "reconciliation": {
    "warmup_days": 30,
    "preferred_tolerance_days": 2,
    "max_correlation_days": 30,
    "near_seconds": 120,
    "nsf_retention": "inferred_trigger",
    "nsf_retention_status": "provisional issuer-side velocity scenario; not a debit or active obligation"
  },
  "projection": {
    "overnight_count": 7,
    "horizon_days": 90
  }
};
