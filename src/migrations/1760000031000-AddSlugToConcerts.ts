import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSlugToConcerts1760000031000 implements MigrationInterface {
  name = 'AddSlugToConcerts1760000031000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "concerts" ADD COLUMN IF NOT EXISTS "slug" character varying(180)`,
    );

    await queryRunner.query(`
      WITH base_slugs AS (
        SELECT
          id,
          created_at,
          left(
            to_char((starts_at AT TIME ZONE 'America/New_York'), 'YYYY-MM-DD') || '-' ||
            coalesce(
              nullif(
                trim(
                  both '-' FROM regexp_replace(
                    lower(regexp_replace(coalesce(title, ''), '[''’]', '', 'g')),
                    '[^a-z0-9]+',
                    '-',
                    'g'
                  )
                ),
                ''
              ),
              'show'
            ),
            180
          ) AS raw_base
        FROM "concerts"
        WHERE "slug" IS NULL
      ),
      clean_bases AS (
        SELECT
          id,
          created_at,
          coalesce(nullif(trim(trailing '-' FROM raw_base), ''), 'show') AS base_slug
        FROM base_slugs
      ),
      numbered AS (
        SELECT
          id,
          base_slug,
          row_number() OVER (
            PARTITION BY base_slug
            ORDER BY created_at ASC, id ASC
          ) AS rn
        FROM clean_bases
      )
      UPDATE "concerts" c
      SET "slug" = CASE
        WHEN n.rn = 1 THEN n.base_slug
        ELSE trim(trailing '-' FROM left(n.base_slug, 180 - length('-' || n.rn::text))) || '-' || n.rn::text
      END
      FROM numbered n
      WHERE c.id = n.id
    `);

    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_concerts_slug" ON "concerts" ("slug")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_concerts_slug"`);
    await queryRunner.query(
      `ALTER TABLE "concerts" DROP COLUMN IF EXISTS "slug"`,
    );
  }
}
