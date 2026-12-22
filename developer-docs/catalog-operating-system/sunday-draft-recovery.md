# Sunday Draft Reliability And Recovery

Sunday staging and Monday refresh share one short-lived execution claim per
newsletter edition. PostgreSQL grants it with a conditional update; there are no
explicit row locks, new queues, or new services. A second instance skips staging
while the claim is held. The winner reloads the edition before using its saved
Beehiiv post ID. Claims are released after completion and expire after four
minutes if the process disappears.

The Step 7b timeout aborts Beehiiv HTTP requests. If model generation finishes
late, cancellation checks prevent subsequent staging. A response arriving after
timeout cannot change the edition to staged. An HTTP request already received by
Beehiiv may still complete remotely; its uncertain outcome uses the recovery
policy below. The model request itself may still finish and incur usage.

## Unknown Create Results

Before the first Beehiiv POST, Nido records `beehiiv_create_attempted_at`. If the
request times out or the response is lost, Nido does not assume creation failed.
A retry looks for the matching Sunday draft and routes it through the existing
external-edit guard. An unavailable recovery lookup fails safely without POST.
If no matching post is found after an earlier attempt, staging stops for operator
review, even when `forceOverwrite` is set. That flag permits overwriting known
drafts, not creating another one after an uncertain request.

For a blocked edition, inspect Beehiiv before retrying. Recover/link the correct
post with a maintainer-approved edition-ledger correction. If an operator confirms no
post exists, a maintainer may clear the creation-attempt marker with explicit
approval, then retry. Do not clear the marker merely because a request timed out
or a draft is absent from the recent-post lookup. No automatic reset is provided.

## Deployment And Rollback

Run `1760000032000-AddNewsletterDraftStagingClaim` before the new API revision. It
adds three nullable fields to `newsletter_editions`; existing edition data is
unchanged. Normal rollback is to the preceding API revision while retaining these
additive columns. Only rehearse `down` in a disposable database; removing the
columns also removes claim and uncertain-request evidence.

After dev deployment, use a test edition to verify overlapping refreshes stage
one draft, retries reuse its ID, and manual Beehiiv edits require confirmation.
Live checks must use fixtures rather than real concert listings.

## Verification Evidence

- Full `npm run agent:gate`: passed, including 886 API tests, 179 client tests,
  contract/harness checks, and both application builds.
- Focused regression tests cover late generation, late Beehiiv responses,
  delayed approval reads, shared claims, and pre-write ownership validation.
- Disposable PostgreSQL 13: migration up/down/up passed. Two independent
  connections produced one staging winner; stale-owner edition and approval
  updates were rejected. No live Beehiiv requests or dev catalog writes were used.
- Independent read-only review confirmed the timeout and ownership fixes.
