import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddNewsletterDraftStagingClaim1760000032000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "newsletter_editions"
      ADD COLUMN "draft_staging_owner" uuid,
      ADD COLUMN "draft_staging_expires_at" timestamptz,
      ADD COLUMN "beehiiv_create_attempted_at" timestamptz`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "newsletter_editions"
      DROP COLUMN "beehiiv_create_attempted_at",
      DROP COLUMN "draft_staging_expires_at",
      DROP COLUMN "draft_staging_owner"`);
  }
}
