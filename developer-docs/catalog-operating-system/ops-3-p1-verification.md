# OPS-3 Publication Boundary and Approval Verification

PR #258's P1 correction pass keeps feed discovery separate from publication:

- Live sync stages proposals only, including events mapped to approved or
  editorially locked concerts. Google Calendar requests include cancellations.
- A staging error marks the sync job failed; there is no canonical upsert fallback.
- Changed approved/rejected source events receive a new fingerprinted revision.
  Previous decisions remain intact. Pending changes are reclassified against
  their current target, including a pending addition becoming a cancellation.
- Approval conditionally claims a pending fingerprint inside one transaction.
  Concerts, venues, bands, lineups, and the review decision share that transaction.
  No explicit row locks are used. Repeated concurrent approvals publish once.
- A partial unique index permits only one approved addition for a source-event
  identity, even when distinct fingerprints created different proposal IDs.
  A competing approval rolls back and returns HTTP 409; the duplicate stays
  pending for rejection or reconciliation against the published concert.
- Incomplete proposals are rejected server-side. Update/cancellation approval
  checks the staged old values and the concert version before applying changes,
  so intervening admin edits are not silently overwritten.

The completeness evaluator expects venue `region`; proposal `state` is mapped
to that existing contract. This small P2 overlap is required to enforce the P1
approval gate without blocking valid additions.

## Repeatable Checks

Run focused tests and then the complete gate:

```bash
npx jest --runInBand src/concert-sync/concert-sync.service.spec.ts src/concert-sync/catalog-feed-to-proposal.spec.ts src/concert-sync/services/catalog-reconciliation.service.spec.ts
npm run agent:gate
```

The checked-in PostgreSQL rehearsal is intentionally not in the universal gate.
Point it only at a fresh disposable PostgreSQL database on `127.0.0.1`, with a
database name beginning `nido_pr258_`, normal `DB_*` settings, and explicit
`ALLOW_DISPOSABLE_DB=true`:

```bash
node -r ts-node/register test/catalog-proposal-postgres.rehearsal.ts
```

It applies all migrations, reverts/reapplies the new revision-index migration,
then checks concurrent approval, completeness rejection, zero preapproval
canonical writes, approved/rejected history, cancellation reclassification,
stale admin edits, and transactional rollback. It makes no model/API calls.

## Rollback and Remaining Scope

Prefer rolling back the application while retaining the additive proposal
history schema. Migration 1760000028000 refuses a schema downgrade once multiple
revisions exist for a source event; it never deletes review history to force a
downgrade. Rehearse schema down/up only before generating revision history.
The earlier migration's populated-data downgrade limitations remain unchanged.

This pass does not resolve the remaining P2 review findings: proposal UI
pagination/feedback, source activation enforcement, run-scoped AI budgets, or
the wider populated-data rollback policy. No UI or cloud configuration changes
are included. PR #258 still needs final review and authenticated dev smoke tests
after an approved merge; #242 is not declared complete by these corrections.
