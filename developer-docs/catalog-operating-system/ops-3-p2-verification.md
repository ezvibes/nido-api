# OPS-3 P2 Verification & Operating Guide

## Overview

This document summarizes the P2 pass for Issue #242 and PR #258:

1. Catalog source activation enforcement (fail-closed for inactive/unknown feeds before external fetch or AI calls).
2. Accessible Vue proposal rejection modal with cancel/escape guarantees, and visible in-view alerts for approval conflicts and success.
3. Server-backed proposal pagination with total counts and selection resets across filter/page switches.
4. Bounded PostgreSQL concert candidate matching in SQL before relation hydration.

## Source Registry Configuration

Registered sources reside in the `catalog_sources` table:

- `ezvibes-gcal`: GCal source (`url: 'primary'`, `is_active: true`)
- `jambase-nc-ical`: JamBase NC iCal (`url: 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics'`, `is_active: true`)
- `triangle-shows-ical`: Triangle Shows iCal (`url: 'https://triangleshows.com/feed.ics'`, `is_active: false`)

### Identity Resolution & Config Flags

- GCal feeds resolve via:
  - Exact source ID (`ezvibes-gcal`) or URL (`primary`)
  - `GOOGLE_CALENDAR_ID` or `GOOGLE_CALENDAR_EMAIL` (default: `ezvibesinc@gmail.com`)
- iCal feeds resolve via:
  - Exact source ID (`jambase-nc-ical`, `triangle-shows-ical`) or URL
  - Exact `JAMBASE_ICAL_URL` alias when configured; fetching still uses the registered URL.
  - Substring/domain-name lookalikes are not accepted as source identity.
  - Source IDs are translated to their registered fetch URL/calendar identity before fetching.
- **Fail-Closed Enforcement**:
  - Inactive sources (e.g. `triangle-shows-ical` pending policy approval) immediately fail closed with actionable feedback before external fetch, AI, or proposals mutation.
  - Unknown sources (unregistered feeds) immediately fail closed with a list of known sources.
  - Offline fixture tests (`sampleEvents`) bypass live source validation and remain 100% network-free.

## Manual Smoke Steps

### 1. Catalog Source Activation & Fail-Closed Checks

1. Authenticate as an admin in local or dev environment.
2. Trigger a sync job with `calendarId: "triangle-shows-ical"` or `"https://triangleshows.com/feed.ics"`:
   - Expected: HTTP 400 Bad Request: `Catalog source "Triangle Shows iCal" (triangle-shows-ical) is inactive. Enable the source in the catalog source registry before syncing. Triangle Shows remains disabled pending policy approval.`
3. Trigger a sync job with `calendarId: "https://unregistered-domain.invalid/events.ics"`:
   - Expected: HTTP 400 Bad Request: `Catalog source ... is not registered in catalog_sources. Known sources: ezvibes-gcal, jambase-nc-ical, triangle-shows-ical.`
4. Trigger a sync job with `calendarId: "ezvibesinc@gmail.com"` or `"primary"`:
   - Expected: Succeeds and stages pending proposals with `sourceId: "ezvibes-gcal"`.

### 2. Proposal Rejection Modal

1. Navigate to `/admin/concerts` and switch to the **Proposal Queue (OPS-3)** tab.
2. On any pending proposal, click **Reject**.
3. Verify the accessible dialog opens displaying the proposed concert title and optional reason textarea.
4. Click **Cancel** or press the **Escape** key:
   - Expected: Dialog closes immediately without sending any network request or changing proposal status.
5. Re-open the dialog, input an optional note (e.g., "Duplicate venue submission"), and click **Reject**:
   - Expected: Proposal status updates to `rejected` and visible notice `"Proposal rejected."` renders at the top of the proposal queue.

### 3. Visible Success & Stale Conflict Feedback

1. Attempt a batch approval of a proposal whose revision is stale or conflicting.
2. Expected: The visible proposal view renders an alert message (e.g., `"Another revision of this source event is already published..."` or `"Unable to batch approve proposals."`) directly within the view without requiring navigation.

### 4. Proposal Pagination & Filter Resets

1. In the **Proposal Queue (OPS-3)** tab, observe the proposal result summary (e.g., `1-25 of 45 proposals`).
2. Select one or more proposals via checkbox.
3. Click **Next** on pagination controls:
   - Expected: Loads the next page of proposals; selection checkboxes are cleanly reset.
4. Change the filter (e.g., from Status "Pending" to "Approved" or Change Type to "Cancellations"):
   - Expected: Proposal page resets to page 1 and selection checkboxes are reset.

## Automated Verification

Run targeted spec suites:

```bash
npx jest src/concert-sync/concert-sync.service.spec.ts src/concert-sync/catalog-feed-to-proposal.spec.ts src/concert-sync/services/catalog-reconciliation.service.spec.ts
npm test --prefix client
```

Run universal project verification gate:

```bash
npm run agent:gate
```

## Independent Verification — December 12, 2026

- Full gate passed: 763 API tests, 148 client tests, API/client builds, and contract/newsletter harness checks.
- Fresh disposable PostgreSQL database passed migration up/down/up and the checked-in proposal rehearsal, including concurrent approval, revision history, stale edits, and atomic rollback.
- Browser checks used the actual Vue admin page with mocked authentication/API fixtures: page two displayed item 26, Escape cancelled rejection, a failed rejection remained visible and retryable, and successful rejection returned to page one with 25 items and a success notice.
- These local checks do not establish authenticated dev or live-feed readiness. After deployment, run the manual smoke steps above against dev before closing #242.
- Source-name lookalikes are covered by regression tests. No row locks were introduced.
