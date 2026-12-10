import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogChangeProposals1760000026000 implements MigrationInterface {
  name = 'CreateCatalogChangeProposals1760000026000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "catalog_change_proposals" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "source_id" varchar(128) NOT NULL,
        "source_event_id" varchar(255) NOT NULL,
        "source_fingerprint" varchar(128) NOT NULL,
        "change_type" varchar(32) NOT NULL DEFAULT 'addition',
        "status" varchar(32) NOT NULL DEFAULT 'pending',
        "proposed_patch" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "provenance" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "target_concert_id" uuid NULL,
        "decided_by_user_id" integer NULL,
        "decision_note" text NULL,
        "decided_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_change_proposals" PRIMARY KEY ("id"),
        CONSTRAINT "FK_catalog_change_proposals_target_concert" FOREIGN KEY ("target_concert_id") REFERENCES "concerts"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_catalog_change_proposals_decided_by_user" FOREIGN KEY ("decided_by_user_id") REFERENCES "user"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_catalog_change_proposals_change_type" CHECK ("change_type" IN ('addition', 'update', 'cancellation')),
        CONSTRAINT "CHK_catalog_change_proposals_status" CHECK ("status" IN ('pending', 'approved', 'rejected'))
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_catalog_change_proposals_source_event"
      ON "catalog_change_proposals" ("source_id", "source_event_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_catalog_change_proposals_status_created_at"
      ON "catalog_change_proposals" ("status", "created_at")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_catalog_change_proposals_source_fingerprint"
      ON "catalog_change_proposals" ("source_fingerprint")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_catalog_change_proposals_source_fingerprint"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_catalog_change_proposals_status_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_catalog_change_proposals_source_event"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "catalog_change_proposals"`);
  }
}
