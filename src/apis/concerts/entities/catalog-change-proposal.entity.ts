import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type {
  CatalogChangeType,
  CatalogProposalStatus,
  ProposalProvenance,
  ProposedConcertPatch,
  VerificationMode,
} from '../../../contracts';
import { Concert } from './concert.entity';
import { User } from '../../users/entities/user.entity';

@Entity({ name: 'catalog_change_proposals' })
@Unique('UQ_catalog_change_proposals_source_event', [
  'sourceId',
  'sourceEventId',
  'sourceFingerprint',
])
@Index('IDX_catalog_change_proposals_status_created_at', [
  'status',
  'createdAt',
])
@Index('IDX_catalog_change_proposals_source_fingerprint', ['sourceFingerprint'])
@Index(
  'UQ_catalog_approved_addition_source_event',
  ['sourceId', 'sourceEventId'],
  {
    unique: true,
    where: "status = 'approved' AND change_type = 'addition'",
  },
)
export class CatalogChangeProposal {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'source_id', type: 'varchar', length: 128 })
  sourceId: string;

  @Column({ name: 'source_event_id', type: 'varchar', length: 255 })
  sourceEventId: string;

  @Column({ name: 'source_fingerprint', type: 'varchar', length: 128 })
  sourceFingerprint: string;

  @Column({
    name: 'change_type',
    type: 'varchar',
    length: 32,
    default: 'addition',
  })
  changeType: CatalogChangeType;

  @Column({
    name: 'status',
    type: 'varchar',
    length: 32,
    default: 'pending',
  })
  status: CatalogProposalStatus;

  @Column({
    name: 'proposed_patch',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  proposedPatch: ProposedConcertPatch;

  /**
   * Alias for proposedPatch to conform to proposed_payload requirement.
   */
  get proposedPayload(): ProposedConcertPatch {
    return this.proposedPatch;
  }

  @Column({
    name: 'field_diffs',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  fieldDiffs: Record<string, { oldValue: unknown; newValue: unknown }>;

  @Column({
    name: 'completeness_passed',
    type: 'boolean',
    default: false,
  })
  completenessPassed: boolean;

  @Column({
    name: 'verification_mode',
    type: 'varchar',
    length: 32,
    default: 'deterministic',
  })
  verificationMode: VerificationMode;

  @Column({
    name: 'source_url',
    type: 'varchar',
    length: 2048,
    nullable: true,
  })
  sourceUrl: string | null;

  @Column({
    name: 'retrieved_at',
    type: 'timestamptz',
    nullable: true,
  })
  retrievedAt: Date | null;

  @Column({
    name: 'provenance',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  provenance: ProposalProvenance;

  @Column({ name: 'target_concert_id', type: 'uuid', nullable: true })
  targetConcertId: string | null;

  @ManyToOne(() => Concert, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'target_concert_id' })
  targetConcert?: Concert | null;

  @Column({ name: 'decided_by_user_id', type: 'integer', nullable: true })
  decidedByUserId: number | null;

  @ManyToOne(() => User, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'decided_by_user_id' })
  decidedByUser?: User | null;

  @Column({ name: 'decision_note', type: 'text', nullable: true })
  decisionNote: string | null;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
