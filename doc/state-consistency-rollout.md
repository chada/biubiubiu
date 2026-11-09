# State consistency: three-batch rollout

This work uses one draft pull request and the branch
`codex/state-consistency-three-batches`, based on main at
`e0f598086fdb30b0bb5a21c58c902d271ac0688e`.

Implementation and independent acceptance are separate steps. Keep the pull
request in draft until all three batches have been accepted. Do not deploy or
merge as part of implementation.

## Batch 1: request ordering and guarded transitions

Status: independently accepted on the current-main implementation, 2026-11-09.

- SM-01: shared read/write ordering, unread consistency, scoped deferred deletion,
  route and identity isolation, and native authentication safety.
- SM-02: device/account authentication distinctions, verified claim prompts,
  registration retries, and authoritative recovery after failed sign-out.
- SM-03: only sending scheduled jobs may complete; count successful transitions.
- SM-04: atomically require unused, unexpired invitation/reset credentials.

Evidence: `state-consistency-batch-1-migration.md`. The independently verified
project suite has 460 passing tests. Two additional review scenarios also pass.

## Batch 2: explicit identity and business-state contracts

Status: planned; implementation must receive independent acceptance before
being added to the shared pull request.

- SM-05: distinguish pending approval, active and administratively disabled
  devices across API and UI, retaining compatibility for existing clients.
- SM-06: centralize client access transitions and invariants without rewriting
  the established UI or dropping batch-one concurrency protections.
- SM-07: make password-reset consumption, password changes and session
  invalidation consistent; separate automatic sign-in from completed recovery.
- SM-08: bind a device claim/transfer to the verified expected account and
  ownership snapshot at the server, rather than relying solely on client checks.

Before implementation, document the exact API compatibility and failure/recovery
contracts. Verify actual Better Auth and D1 capabilities; do not assume several
adapter calls form one transaction. Never reopen a consumed reset credential
merely because subsequent sign-in failed.

## Batch 3: reliable propagation and shared mechanisms

Status: not started. Scope will be refined after batch-two acceptance.

- Separate logical question closure from delivery of closure updates, with
  durable retry only where needed and safe repeat processing.
- Consolidate genuinely repeated request/submission mechanisms and add useful
  transition observability; do not introduce a framework just to name states.
- Verify interactions with current re-alerts, answer-wakeup Durable Objects,
  access controls and existing notification behavior.

## Acceptance and release boundaries

- Each batch preserves existing tests and adds failure-path/concurrency coverage.
- Run full tests, typecheck, app build and site build; distinguish baseline
  environment failures from new regressions and never hide failures with skips.
- Record real-browser/WebAuthn/Push and production D1/cron validation separately;
  local automated acceptance is not a production end-to-end guarantee.
- Preserve the original directory `/Users/chada/Desktop/biubiubiu` unchanged.
  All ongoing implementation is in the current-main migration clone.
- Only reviewed batch changes should be committed/pushed to the shared branch.
  Do not create a separate PR for each batch or force-push unrelated history.
