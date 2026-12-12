import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { FirebaseAuthGuard } from '../../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../../auth/guards/admin-email.guard';
import { UserService } from '../users/user.service';
import { CatalogChangeProposal } from './entities/catalog-change-proposal.entity';
import { CatalogSource } from './entities/catalog-source.entity';
import { CatalogReconciliationService } from '../../concert-sync/services/catalog-reconciliation.service';
import { BatchProposalApprovalDto } from './dto/batch-proposal-approval.dto';
import {
  ListProposalsDto,
  ProposalChangeTypeFilter,
  ProposalStatusFilter,
} from './dto/list-proposals.dto';

@Controller('admin/proposals')
@UseGuards(FirebaseAuthGuard, AdminEmailGuard)
@ApiTags('Admin Catalog Proposals')
@ApiBearerAuth()
export class AdminProposalController {
  constructor(
    @InjectRepository(CatalogChangeProposal)
    private readonly proposalRepository: Repository<CatalogChangeProposal>,
    @InjectRepository(CatalogSource)
    private readonly sourceRepository: Repository<CatalogSource>,
    private readonly reconciliationService: CatalogReconciliationService,
    private readonly userService: UserService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List staged catalog proposals for Monday human review',
    description:
      'Returns pending, approved, or rejected proposals staged from deterministic feed ingestion.',
  })
  async list(@Query() query: ListProposalsDto) {
    const qb = this.proposalRepository
      .createQueryBuilder('proposal')
      .leftJoinAndSelect('proposal.targetConcert', 'targetConcert')
      .leftJoinAndSelect('proposal.decidedByUser', 'decidedByUser')
      .orderBy('proposal.createdAt', 'DESC');

    if (query.status && query.status !== ProposalStatusFilter.ALL) {
      qb.andWhere('proposal.status = :status', { status: query.status });
    }

    if (query.changeType && query.changeType !== ProposalChangeTypeFilter.ALL) {
      qb.andWhere('proposal.changeType = :changeType', {
        changeType: query.changeType,
      });
    }

    if (query.completenessPassed !== undefined) {
      qb.andWhere('proposal.completenessPassed = :completenessPassed', {
        completenessPassed: query.completenessPassed,
      });
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    qb.skip((page - 1) * pageSize).take(pageSize);

    const [items, total] = await qb.getManyAndCount();

    const pendingCount = await this.proposalRepository.count({
      where: { status: 'pending' },
    });
    const cancellationCount = await this.proposalRepository.count({
      where: { status: 'pending', changeType: 'cancellation' },
    });
    const updateCount = await this.proposalRepository.count({
      where: { status: 'pending', changeType: 'update' },
    });
    const additionCount = await this.proposalRepository.count({
      where: { status: 'pending', changeType: 'addition' },
    });

    return {
      items,
      total,
      page,
      pageSize,
      pendingCount,
      cancellationCount,
      updateCount,
      additionCount,
    };
  }

  @Post('batch-approve')
  @ApiOperation({
    summary: '1-click batch approval of selected catalog change proposals',
    description:
      'Atomically approves completeness-passing proposals, creating canonical concerts and bands for additions, or applying updates/cancellations.',
  })
  @ApiBody({ type: BatchProposalApprovalDto })
  async batchApprove(
    @Body() body: BatchProposalApprovalDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    return this.reconciliationService.batchApproveProposals(
      body.proposalIds,
      reviewer,
    );
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a single proposal' })
  @ApiParam({ name: 'id', description: 'Proposal UUID' })
  async approve(@Param('id') id: string, @CurrentUser() user: DecodedIdToken) {
    const reviewer = await this.userService.syncFromToken(user);
    return this.reconciliationService.batchApproveProposals([id], reviewer);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject a single proposal' })
  @ApiParam({ name: 'id', description: 'Proposal UUID' })
  async reject(
    @Param('id') id: string,
    @Body() body: { decisionNote?: string },
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    return this.reconciliationService.rejectProposal(
      id,
      reviewer,
      body?.decisionNote,
    );
  }

  @Get('sources')
  @ApiOperation({ summary: 'List catalog feed sources in the source registry' })
  async listSources() {
    return this.reconciliationService.listSources();
  }
}
