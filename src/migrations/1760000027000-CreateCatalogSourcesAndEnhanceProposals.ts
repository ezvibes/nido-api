import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogSourcesAndEnhanceProposals1760000027000 implements MigrationInterface {
  name = 'CreateCatalogSourcesAndEnhanceProposals1760000027000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create catalog_sources registry table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "catalog_sources" (
        "id" varchar(128) NOT NULL,
        "name" varchar(255) NOT NULL,
        "source_type" varchar(32) NOT NULL,
        "url" text NOT NULL,
        "region" varchar(64) NOT NULL DEFAULT 'nc',
        "is_active" boolean NOT NULL DEFAULT true,
        "last_fetched_at" timestamptz NULL,
        "last_snapshot_uri" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_sources" PRIMARY KEY ("id")
      )
    `);

    // 2. Seed initial sources (Triangle Shows kept disabled pending source policy approval)
    await queryRunner.query(`
      INSERT INTO "catalog_sources" ("id", "name", "source_type", "url", "region", "is_active")
      VALUES
        ('ezvibes-gcal', 'EZ Vibes GCal', 'gcal', 'primary', 'nc', true),
        ('jambase-nc-ical', 'JamBase NC iCal', 'ical', 'https://www.jambase.com/concerts/us/north-carolina/feed', 'nc', true),
        ('triangle-shows-ical', 'Triangle Shows iCal', 'ical', 'https://triangleshows.com/feed.ics', 'nc', false)
      ON CONFLICT ("id") DO NOTHING
    `);

    // 3. Enhance catalog_change_proposals with diff, verification, and provenance fields
    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      ADD COLUMN IF NOT EXISTS "field_diffs" jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS "completeness_passed" boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "verification_mode" varchar(32) NOT NULL DEFAULT 'deterministic',
      ADD COLUMN IF NOT EXISTS "source_url" varchar(2048) NULL,
      ADD COLUMN IF NOT EXISTS "retrieved_at" timestamptz NULL
    `);

    // 4. Update change_type check constraint to include 'duplicate'
    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      DROP CONSTRAINT IF EXISTS "CHK_catalog_change_proposals_change_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      ADD CONSTRAINT "CHK_catalog_change_proposals_change_type"
      CHECK ("change_type" IN ('addition', 'update', 'cancellation', 'duplicate'))
    `);

    // 5. Update concerts catalog_status check constraint to support 'cancelled' and 'postponed'
    await queryRunner.query(`
      ALTER TABLE "concerts"
      DROP CONSTRAINT IF EXISTS "CHK_concerts_catalog_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "concerts"
      ADD CONSTRAINT "CHK_concerts_catalog_status"
      CHECK ("catalog_status" IN ('active', 'hidden', 'archived', 'cancelled', 'postponed'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "concerts"
      DROP CONSTRAINT IF EXISTS "CHK_concerts_catalog_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "concerts"
      ADD CONSTRAINT "CHK_concerts_catalog_status"
      CHECK ("catalog_status" IN ('active', 'hidden', 'archived'))
    `);

    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      DROP CONSTRAINT IF EXISTS "CHK_catalog_change_proposals_change_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      ADD CONSTRAINT "CHK_catalog_change_proposals_change_type"
      CHECK ("change_type" IN ('addition', 'update', 'cancellation'))
    `);

    await queryRunner.query(`
      ALTER TABLE "catalog_change_proposals"
      DROP COLUMN IF EXISTS "retrieved_at",
      DROP COLUMN IF EXISTS "source_url",
      DROP COLUMN IF EXISTS "verification_mode",
      DROP COLUMN IF EXISTS "completeness_passed",
      DROP COLUMN IF EXISTS "field_diffs"
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "catalog_sources"`);
  }
}
