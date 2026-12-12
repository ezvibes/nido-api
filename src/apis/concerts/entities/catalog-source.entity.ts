import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export type CatalogSourceType = 'gcal' | 'ical';

@Entity({ name: 'catalog_sources' })
export class CatalogSource {
  @PrimaryColumn({ type: 'varchar', length: 128 })
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ name: 'source_type', type: 'varchar', length: 32 })
  sourceType: CatalogSourceType;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'varchar', length: 64, default: 'nc' })
  region: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'last_fetched_at', type: 'timestamptz', nullable: true })
  lastFetchedAt: Date | null;

  @Column({ name: 'last_snapshot_uri', type: 'text', nullable: true })
  lastSnapshotUri: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
