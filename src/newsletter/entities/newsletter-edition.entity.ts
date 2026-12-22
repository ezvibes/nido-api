import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type NewsletterEditionStatus = 'draft' | 'confirmed';

@Entity({ name: 'newsletter_editions' })
export class NewsletterEdition {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('UQ_newsletter_editions_window_key', { unique: true })
  @Column({ name: 'window_key', type: 'varchar', length: 64, unique: true })
  windowKey: string;

  @Index('IDX_newsletter_editions_beehiiv_post_id')
  @Column({
    name: 'beehiiv_post_id',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  beehiivPostId?: string | null;

  @Column({ name: 'draft_staging_owner', type: 'uuid', nullable: true })
  draftStagingOwner?: string | null;

  @Column({
    name: 'draft_staging_expires_at',
    type: 'timestamptz',
    nullable: true,
  })
  draftStagingExpiresAt?: Date | null;

  @Column({
    name: 'beehiiv_create_attempted_at',
    type: 'timestamptz',
    nullable: true,
  })
  beehiivCreateAttemptedAt?: Date | null;

  @Column({ type: 'varchar', length: 32, default: 'draft' })
  status: NewsletterEditionStatus;

  @Column({
    name: 'featured_concert_ids',
    type: 'jsonb',
    default: () => "'[]'::jsonb",
  })
  featuredConcertIds: string[];

  @Column({
    name: 'spotlight_metadata',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  spotlightMetadata: Record<string, unknown>;

  @Column({ name: 'draft_staged_at', type: 'timestamptz', nullable: true })
  draftStagedAt?: Date | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
