import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNewsletterEditions1760000030000 implements MigrationInterface {
  name = 'CreateNewsletterEditions1760000030000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "newsletter_editions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "window_key" varchar(64) NOT NULL,
        "beehiiv_post_id" varchar(128) NULL,
        "status" varchar(32) NOT NULL DEFAULT 'draft',
        "featured_concert_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "spotlight_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "draft_staged_at" timestamptz NULL,
        "published_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_newsletter_editions" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_newsletter_editions_status" CHECK ("status" IN ('draft', 'confirmed'))
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_newsletter_editions_window_key"
      ON "newsletter_editions" ("window_key")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_newsletter_editions_beehiiv_post_id"
      ON "newsletter_editions" ("beehiiv_post_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_newsletter_editions_status_published_at"
      ON "newsletter_editions" ("status", "published_at")
    `);
  }

  /**
   * Note: In a populated production database, rollback should normally retain
   * `newsletter_editions` history rather than running `down()` destructively.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_newsletter_editions_status_published_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_newsletter_editions_beehiiv_post_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."UQ_newsletter_editions_window_key"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "newsletter_editions"`);
  }
}
