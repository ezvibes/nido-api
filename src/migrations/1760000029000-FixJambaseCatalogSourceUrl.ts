import { MigrationInterface, QueryRunner } from 'typeorm';

export class FixJambaseCatalogSourceUrl1760000029000 implements MigrationInterface {
  name = 'FixJambaseCatalogSourceUrl1760000029000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "catalog_sources"
      SET "url" = 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics'
      WHERE "id" = 'jambase-nc-ical'
        AND "url" = 'https://www.jambase.com/concerts/us/north-carolina/feed'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "catalog_sources"
      SET "url" = 'https://www.jambase.com/concerts/us/north-carolina/feed'
      WHERE "id" = 'jambase-nc-ical'
        AND "url" = 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics'
    `);
  }
}
