import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export enum ProposalStatusFilter {
  ALL = 'all',
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum ProposalChangeTypeFilter {
  ALL = 'all',
  ADDITION = 'addition',
  UPDATE = 'update',
  CANCELLATION = 'cancellation',
  DUPLICATE = 'duplicate',
}

export class ListProposalsDto {
  @ApiPropertyOptional({
    enum: ProposalStatusFilter,
    default: ProposalStatusFilter.PENDING,
  })
  @IsOptional()
  @IsEnum(ProposalStatusFilter)
  status?: ProposalStatusFilter = ProposalStatusFilter.PENDING;

  @ApiPropertyOptional({
    enum: ProposalChangeTypeFilter,
    default: ProposalChangeTypeFilter.ALL,
  })
  @IsOptional()
  @IsEnum(ProposalChangeTypeFilter)
  changeType?: ProposalChangeTypeFilter = ProposalChangeTypeFilter.ALL;

  @ApiPropertyOptional({
    description:
      'When true, filter to proposals satisfying minimum completeness.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return undefined;
  })
  @IsBoolean()
  completenessPassed?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }) => (value ? Number.parseInt(value, 10) : 1))
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Transform(({ value }) => (value ? Number.parseInt(value, 10) : 50))
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number = 50;
}
