import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { UserService } from '../users/user.service';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { FirebaseAuthGuard } from '../../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../../auth/guards/admin-email.guard';
import { ConcertService } from './concert.service';
import { IngestionService } from '../../ingestion/ingestion.service';
import { UploadableFile } from '../../ingestion/interfaces/uploadable-file.interface';
import { SetConcertApprovalDto } from './dto/set-concert-approval.dto';
import { BulkConcertApprovalDto } from './dto/bulk-concert-approval.dto';
import {
  AdminConcertListResponseDto,
  AdminConcertResponseDto,
} from './dto/concert-response.dto';
import { ListAdminConcertsDto } from './dto/list-admin-concerts.dto';
import { UpdateAdminConcertDto } from './dto/update-admin-concert.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CatalogChangeProposal } from './entities/catalog-change-proposal.entity';
import { CatalogSource } from './entities/catalog-source.entity';
import { CatalogReconciliationService } from '../../concert-sync/services/catalog-reconciliation.service';
import { BatchProposalApprovalDto } from './dto/batch-proposal-approval.dto';
import {
  ListProposalsDto,
  ProposalChangeTypeFilter,
  ProposalStatusFilter,
} from './dto/list-proposals.dto';

@Controller('admin/concerts')
@UseGuards(FirebaseAuthGuard, AdminEmailGuard)
@ApiTags('Admin Concerts')
@ApiBearerAuth()
export class AdminConcertController {
  constructor(
    private readonly concertService: ConcertService,
    private readonly userService: UserService,
    private readonly ingestionService: IngestionService,
    @Optional()
    @InjectRepository(CatalogChangeProposal)
    private readonly proposalRepository?: Repository<CatalogChangeProposal>,
    @Optional()
    @InjectRepository(CatalogSource)
    private readonly sourceRepository?: Repository<CatalogSource>,
    @Optional()
    private readonly reconciliationService?: CatalogReconciliationService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List concerts for catalog administration',
    description:
      'Returns a paginated, searchable catalog to authenticated admins. Includes active, hidden, and archived records and defaults to all catalog states.',
  })
  @ApiOkResponse({ type: AdminConcertListResponseDto })
  async list(@Query() query: ListAdminConcertsDto) {
    return this.concertService.findAllAdmin(query);
  }

  @Get('proposals')
  @ApiOperation({
    summary: 'List staged catalog proposals for Monday human review',
  })
  async listProposals(@Query() query: ListProposalsDto) {
    if (!this.proposalRepository) {
      return {
        items: [],
        total: 0,
        pendingCount: 0,
        cancellationCount: 0,
        updateCount: 0,
        additionCount: 0,
      };
    }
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

  @Post('proposals/batch-approve')
  @ApiOperation({
    summary: '1-click batch approval of selected catalog change proposals',
  })
  async batchApproveProposals(
    @Body() body: BatchProposalApprovalDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    if (!this.reconciliationService) {
      throw new Error('ReconciliationService not available');
    }
    return this.reconciliationService.batchApproveProposals(
      body.proposalIds,
      reviewer,
    );
  }

  @Post('proposals/:id/approve')
  @ApiOperation({ summary: 'Approve a single proposal' })
  async approveProposal(
    @Param('id') id: string,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    if (!this.reconciliationService) {
      throw new Error('ReconciliationService not available');
    }
    return this.reconciliationService.batchApproveProposals([id], reviewer);
  }

  @Post('proposals/:id/reject')
  @ApiOperation({ summary: 'Reject a single proposal' })
  async rejectProposal(
    @Param('id') id: string,
    @Body() body: { decisionNote?: string },
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    if (!this.reconciliationService) {
      throw new Error('ReconciliationService not available');
    }
    return this.reconciliationService.rejectProposal(
      id,
      reviewer,
      body?.decisionNote,
    );
  }

  @Get('sources')
  @ApiOperation({ summary: 'List catalog feed sources' })
  async listSources() {
    if (!this.reconciliationService) {
      return [];
    }
    return this.reconciliationService.listSources();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a concert for catalog administration' })
  @ApiParam({ name: 'id', description: 'Concert id' })
  @ApiOkResponse({ type: AdminConcertResponseDto })
  @ApiNotFoundResponse({ description: 'Concert not found.' })
  async get(@Param('id') id: string) {
    return this.concertService.findOneAdmin(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit concert content and editorial catalog state',
    description:
      'Applies the supported content, venue, visibility, Featured, and sync-authority fields as one authoritative admin operation. Uses expectedVersion for lock-free optimistic concurrency. A stale request returns 409 and never overwrites the newer record. Editing source-managed content pauses calendar overwrites until explicitly resumed.',
  })
  @ApiParam({ name: 'id', description: 'Concert id' })
  @ApiBody({ type: UpdateAdminConcertDto })
  @ApiOkResponse({ type: AdminConcertResponseDto })
  @ApiBadRequestResponse({
    description:
      'The request contains invalid fields, exceeds storage limits, or attempts to Feature a non-active concert.',
  })
  @ApiNotFoundResponse({ description: 'Concert not found.' })
  @ApiConflictResponse({
    description:
      'The concert changed after the admin loaded it. Reload the current version before retrying.',
  })
  async update(@Param('id') id: string, @Body() body: UpdateAdminConcertDto) {
    return this.concertService.updateAdmin(id, body);
  }

  @Put(':id/approval')
  @ApiOperation({
    summary: 'Approve or unapprove a concert for public discovery',
    description:
      'Admin-only endpoint. Active, approved concerts appear in public discovery and can participate in Top Picks scoring. Unapproving removes them from public discovery.',
  })
  @ApiParam({ name: 'id', description: 'Concert id', example: 'concert-uuid' })
  @ApiBody({ type: SetConcertApprovalDto })
  @ApiOkResponse({ type: AdminConcertResponseDto })
  async setApproval(
    @Param('id') id: string,
    @Body() body: SetConcertApprovalDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    return this.concertService.setAdminApproval(id, reviewer, body.approved);
  }

  @Post('bulk-approval')
  @ApiOperation({
    summary: 'Approve or unapprove multiple concerts in bulk',
    description:
      'Admin-only endpoint. Updates approval status for an array of concerts in one atomic operation.',
  })
  @ApiBody({ type: BulkConcertApprovalDto })
  @ApiOkResponse({
    description: 'Bulk approval result summary.',
    schema: {
      type: 'object',
      properties: {
        totalRequested: { type: 'number', example: 10 },
        updatedCount: { type: 'number', example: 10 },
        approved: { type: 'boolean', example: true },
      },
    },
  })
  async setBulkApproval(
    @Body() body: BulkConcertApprovalDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const reviewer = await this.userService.syncFromToken(user);
    return this.concertService.setBulkAdminApproval(
      body.concertIds,
      reviewer,
      body.approved,
    );
  }

  @Post(':id/poster')
  @ApiOperation({
    summary: 'Upload and attach a poster/flyer image to an existing concert',
    description:
      'Uploads an image file to GCS, marks it approved, and links it directly to this concert.',
  })
  @ApiParam({ name: 'id', description: 'Concert id', example: 'concert-uuid' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        image: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'image', maxCount: 1 },
      ],
      {
        storage: memoryStorage(),
        limits: {
          fileSize: 50 * 1024 * 1024,
        },
      },
    ),
  )
  async uploadPoster(
    @Param('id') id: string,
    @UploadedFiles()
    files: {
      file?: UploadableFile[];
      image?: UploadableFile[];
    },
    @CurrentUser() user: DecodedIdToken,
  ) {
    const profile = await this.userService.syncFromToken(user);
    const file = files?.file?.[0] ?? files?.image?.[0];
    return this.ingestionService.attachPosterToConcert(
      id,
      file,
      user.uid,
      profile.id,
    );
  }
}
