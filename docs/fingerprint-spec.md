# Fingerprint v1 (normative)

SHA-256 of UTF-8 bytes of compact JSON array, serialized as JavaScript `JSON.stringify` with no whitespace. Lowercase 64-character hexadecimal digest. The array is exactly:

`["pp-fp-v1",card_last4,type,occurred_at,timestamp_precision,amount_cents,reported_balance_cents,discriminator_or_null]`

Canonical timestamp is `Date.toISOString()` (UTC, exactly three fractional digits), e.g. `2026-06-01T16:00:00.000Z`; date-only is a Toronto calendar date label encoded as UTC midnight. Timestamp precision is preserved. Strings are ASCII-constrained where applicable. Integer cents use JSON decimal numbers, null literal for unavailable amounts/balances. Optional discriminator defaults to null. Card/account local identifiers, lifecycle, transfer IDs, schedule metadata, evidence status, email delivery metadata and export time are excluded, so stable source facts survive annotation and cross-mailbox import.

A single record can have multiple source notices. Source message IDs are deliberately not retained in v1. Source-level HMAC IDs may be evaluated only via a separate schema version, not required for current imports. Hashes are pseudonymous identifiers, not anonymization or tamper-proof signatures.

Same fingerprint with conflicting canonical annotations is an import conflict unless the defined evidence upgrade applies; identical fingerprints with identical records deduplicate. Different precision/balance/semantic type produces a different fingerprint; do not silently deduplicate based on proximity. If truly indistinguishable legitimate events exist, flag ambiguity and add a stable discriminator only with evidence. If physical card IDs conflict despite matching suffix/fingerprint, resolve the identity before import. A provisional inferred record with different facts does not become the same fingerprint as a later confirmation; preserve its uncertainty and review it separately. No guessed source identity.
