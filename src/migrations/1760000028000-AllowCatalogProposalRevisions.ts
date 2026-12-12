import { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowCatalogProposalRevisions1760000028000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX "UQ_catalog_change_proposals_source_event"',
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_catalog_change_proposals_source_event"
      ON "catalog_change_proposals" (source_id, source_event_id, source_fingerprint)`);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_catalog_approved_addition_source_event"
      ON "catalog_change_proposals" (source_id, source_event_id)
      WHERE status = 'approved' AND change_type = 'addition'`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Never discard reviewed history to make an older schema fit.
    const duplicates =
      await queryRunner.query(`SELECT 1 FROM catalog_change_proposals
      GROUP BY source_id, source_event_id HAVING COUNT(*) > 1 LIMIT 1`);
    if (duplicates.length)
      throw new Error(
        'Proposal revisions exist; retain this additive schema during application rollback.',
      );
    await queryRunner.query(
      'DROP INDEX "UQ_catalog_approved_addition_source_event"',
    );
    await queryRunner.query(
      'DROP INDEX "UQ_catalog_change_proposals_source_event"',
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_catalog_change_proposals_source_event"
      ON "catalog_change_proposals" (source_id, source_event_id)`);
  }
}
