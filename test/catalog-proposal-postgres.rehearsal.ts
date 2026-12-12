import * as assert from 'node:assert/strict';
import dataSource from '../src/data-source';
import { CatalogChangeProposal } from '../src/apis/concerts/entities/catalog-change-proposal.entity';
import { CatalogSource } from '../src/apis/concerts/entities/catalog-source.entity';
import { Concert } from '../src/apis/concerts/entities/concert.entity';
import { User } from '../src/apis/users/entities/user.entity';
import { Band } from '../src/apis/bands/entities/band.entity';
import { Venue } from '../src/apis/venues/entities/venue.entity';
import { BandService } from '../src/apis/bands/band.service';
import { VenueService } from '../src/apis/venues/venue.service';
import { CatalogReconciliationService } from '../src/concert-sync/services/catalog-reconciliation.service';
import type { ReconciliationAdditionInput } from '../src/contracts';

async function main() {
  assert.equal(process.env.ALLOW_DISPOSABLE_DB, 'true');
  assert.equal(process.env.DB_HOST, '127.0.0.1');
  assert.match(process.env.DB_NAME || '', /^nido_pr258_/);
  await dataSource.initialize();
  try {
    await dataSource.runMigrations({ transaction: 'each' });
    await dataSource.undoLastMigration({ transaction: 'each' });
    await dataSource.runMigrations({ transaction: 'each' });
    const proposals = dataSource.getRepository(CatalogChangeProposal);
    const concerts = dataSource.getRepository(Concert);
    assert.equal(await proposals.count(), 0, 'Use a fresh disposable database');
    const bands = dataSource.getRepository(Band);
    const venues = dataSource.getRepository(Venue);
    const service = new CatalogReconciliationService(
      proposals,
      concerts,
      dataSource.getRepository(CatalogSource),
      undefined,
      undefined,
      new VenueService(venues),
      new BandService(bands),
    );
    const reviewer = await dataSource.getRepository(User).save({
      email: 'reviewer@example.invalid',
      uid: 'pr258-rehearsal',
    });
    const input = (
      id: string,
      title = 'Rehearsal Jazz Band',
    ): ReconciliationAdditionInput => ({
      source: {
        sourceId: 'offline-fixture',
        sourceType: 'ical',
        sourceUrl: 'https://example.invalid/calendar',
      },
      event: {
        id,
        summary: title,
        location: 'Fixture Hall, Raleigh, NC',
        start: { dateTime: '2027-03-12T23:00:00Z' },
      },
      retrievedAt: '2026-12-10T12:00:00Z',
    });
    const addition = await service.reconcileFeedEvent(input('addition'));
    assert.equal(addition.proposal.completenessPassed, true);
    assert.equal(await concerts.count(), 0);
    assert.equal(await bands.count(), 0);
    const approvals = await Promise.all(
      Array.from({ length: 4 }, () =>
        service.batchApproveProposals([addition.proposal.id], reviewer),
      ),
    );
    assert.equal(
      approvals.reduce((n, r) => n + r.approvedCount, 0),
      1,
    );
    assert.equal(await concerts.count(), 1);
    const original = await proposals.findOneByOrFail({
      id: addition.proposal.id,
    });
    const changed = await service.reconcileFeedEvent(
      input('addition', 'Revised Jazz Band'),
    );
    assert.notEqual(changed.proposal.id, original.id);
    assert.equal(changed.proposal.changeType, 'update');
    assert.equal(
      (await proposals.findOneByOrFail({ id: original.id })).status,
      'approved',
    );
    assert.equal(
      (await service.reconcileFeedEvent(input('addition', 'Revised Jazz Band')))
        .isDuplicate,
      true,
    );

    await service.batchApproveProposals([changed.proposal.id], reviewer);
    assert.equal(
      (await concerts.findOneByOrFail({ id: original.targetConcertId! })).title,
      'Revised Jazz Band',
    );
    const stale = await service.reconcileFeedEvent(
      input('addition', 'Later Revised Band'),
    );

    // Admin changes made after staging must not be overwritten by a stale proposal.
    await concerts.update(original.targetConcertId!, {
      title: 'Admin correction',
    });
    await assert.rejects(
      service.batchApproveProposals([stale.proposal.id], reviewer),
      /changed since/,
    );
    assert.equal(
      (await proposals.findOneByOrFail({ id: stale.proposal.id })).status,
      'pending',
    );

    const approvedCancellation = await service.reconcileFeedEvent({
      ...input('addition'),
      event: { id: 'addition', status: 'cancelled' },
    });
    assert.equal(approvedCancellation.proposal.changeType, 'cancellation');
    assert.equal(
      approvedCancellation.proposal.targetConcertId,
      original.targetConcertId,
    );
    await service.batchApproveProposals(
      [approvedCancellation.proposal.id],
      reviewer,
    );
    const cancelledConcert = await concerts.findOneByOrFail({
      id: original.targetConcertId!,
    });
    assert.equal(cancelledConcert.catalogStatus, 'cancelled');
    assert.equal(cancelledConcert.title, 'Admin correction');

    const pending = await service.reconcileFeedEvent(
      input('pending', 'Unpublished Show'),
    );
    const cancelled = await service.reconcileFeedEvent({
      ...input('pending', 'Unpublished Show'),
      event: { id: 'pending', status: 'cancelled' },
    });
    assert.equal(cancelled.proposal.id, pending.proposal.id);
    assert.equal(cancelled.proposal.changeType, 'cancellation');
    assert.equal(cancelled.proposal.completenessPassed, false);
    await assert.rejects(
      service.batchApproveProposals([cancelled.proposal.id], reviewer),
      /Incomplete/,
    );

    const rejected = await service.reconcileFeedEvent(
      input('rejected', 'Rejected Show'),
    );
    await service.rejectProposal(rejected.proposal.id, reviewer);
    const revision = await service.reconcileFeedEvent(
      input('rejected', 'Corrected Show'),
    );
    assert.notEqual(revision.proposal.id, rejected.proposal.id);
    assert.equal(
      (await proposals.findOneByOrFail({ id: rejected.proposal.id })).status,
      'rejected',
    );

    const good = await service.reconcileFeedEvent(
      input('rollback-good', 'Rollback Good Band'),
    );
    const bad = await service.reconcileFeedEvent(
      input('rollback-bad', 'X'.repeat(300)),
    );
    const before = [
      await concerts.count(),
      await bands.count(),
      await venues.count(),
    ];
    await assert.rejects(
      service.batchApproveProposals(
        [good.proposal.id, bad.proposal.id],
        reviewer,
      ),
    );
    assert.deepEqual(
      [await concerts.count(), await bands.count(), await venues.count()],
      before,
    );
    for (const id of [good.proposal.id, bad.proposal.id]) {
      assert.equal((await proposals.findOneByOrFail({ id })).status, 'pending');
    }
    // Distinct fingerprints may be staged concurrently for the same source
    // event. Publication uniqueness must span proposal IDs, not just retries.
    const crossRevisionInput = input('cross-revision', 'Cross Revision Band');
    const firstRevision = await service.reconcileFeedEvent(crossRevisionInput);
    const laterEvent = {
      ...crossRevisionInput.event,
      start: { dateTime: '2027-03-13T00:00:00Z' },
    };
    // Recreate the persisted state of raced discovery deterministically, rather
    // than relying on SELECT timing to produce two pending revisions.
    const secondRevision = await proposals.save(
      proposals.create({
        ...firstRevision.proposal,
        id: undefined,
        createdAt: undefined,
        updatedAt: undefined,
        sourceFingerprint: service.computeSourceFingerprint(laterEvent),
        proposedPatch: {
          ...firstRevision.proposal.proposedPatch,
          startsAt: laterEvent.start.dateTime,
        },
      }),
    );
    const competing = [firstRevision, { proposal: secondRevision }];
    assert.equal(new Set(competing.map((r) => r.proposal.id)).size, 2);
    assert.ok(competing.every((r) => r.proposal.changeType === 'addition'));
    const countBefore = await concerts.count();
    const outcomes = await Promise.allSettled(
      competing.map((r) =>
        service.batchApproveProposals([r.proposal.id], reviewer),
      ),
    );
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    const blocked = outcomes.find((r) => r.status === 'rejected');
    assert.ok(blocked && blocked.status === 'rejected');
    assert.equal(blocked.reason.getStatus(), 409);
    assert.match(blocked.reason.message, /already published/);
    assert.equal(await concerts.count(), countBefore + 1);
    const decisions = await proposals.find({
      where: { sourceId: 'offline-fixture', sourceEventId: 'cross-revision' },
    });
    assert.equal(decisions.filter((p) => p.status === 'approved').length, 1);
    assert.equal(decisions.filter((p) => p.status === 'pending').length, 1);

    console.log(
      'PASS: migration up/down/up, concurrent approval across same/different revisions, no preapproval writes, completeness, revision history, cancellation reclassification, stale edits, atomic rollback',
    );
  } finally {
    await dataSource.destroy();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
