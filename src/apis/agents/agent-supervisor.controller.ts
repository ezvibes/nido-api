import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { Observable } from 'rxjs';
import { FirebaseAuthGuard } from '../../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../../auth/guards/admin-email.guard';
import { SchedulerOrAdminGuard } from '../../auth/guards/scheduler-or-admin.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserService } from '../users/user.service';
import { AgentSupervisorService } from './agent-supervisor.service';
import { AgentOpsPersistenceService } from './agent-ops-persistence.service';
import { WorkflowRunnerService } from './workflow-runner.service';
import { WorkflowTasksDispatcherService } from './workflow-tasks-dispatcher.service';
import {
  AgentApprovalStatusSchema,
  AgentRunStatusSchema,
  ReplayWorkflowRunBodySchema,
} from '../../contracts';
import {
  ListAgentRunsQueryDto,
  ReportMissionTelemetryDto,
  ResolveAgentActionItemDto,
  SteerAgentDto,
} from './dto/agent-supervisor.dto';

const ResolveAgentOpsApprovalBodySchema = z.object({
  status: z.enum(['approved', 'revision_requested', 'rejected']),
  decisionNote: z.string().max(1000).optional(),
});

@Controller(['api/agents', 'admin/agents'])
@ApiTags('Admin Agent Supervisor')
@ApiBearerAuth()
export class AgentSupervisorController {
  constructor(
    private readonly supervisorService: AgentSupervisorService,
    private readonly userService: UserService,
    @Optional()
    private readonly agentOpsPersistence?: AgentOpsPersistenceService,
    @Optional()
    private readonly workflowRunnerService?: WorkflowRunnerService,
    @Optional()
    private readonly workflowTasksDispatcher?: WorkflowTasksDispatcherService,
  ) {}

  @Get('status')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Get full multi-agent fleet roster, active runs, KPIs, and pending HITL action items',
  })
  @ApiQuery({
    name: 'fixture',
    required: false,
    description:
      'Set to true in non-production to inspect sanitized demo fixtures',
  })
  async getStatus(@Query('fixture') fixture?: string) {
    return this.supervisorService.getSupervisorStatus({ fixture });
  }

  @Get('runs')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'List recent agent workflow executions with pagination and filters',
  })
  async listRuns(@Query() query: ListAgentRunsQueryDto) {
    return this.supervisorService.listRuns(query);
  }

  @Get('runs/:id')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Get a single agent run with ordered tool trace events and approval state',
  })
  @ApiParam({ name: 'id', description: 'Agent run or session ID' })
  @ApiQuery({ name: 'fixture', required: false })
  async getRun(@Param('id') id: string, @Query('fixture') fixture?: string) {
    return this.supervisorService.getRunById(id, { fixture });
  }

  @Get('action-items')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'List pending Human-in-the-Loop (HITL) action items across Venezia, Firenze, and Frankfurt',
  })
  @ApiQuery({ name: 'fixture', required: false })
  async getActionItems(@Query('fixture') fixture?: string) {
    return this.supervisorService.getActionItems({ fixture });
  }

  @Post('action-items/:id/resolve')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Resolve a pending HITL action item (approve PR, stage newsletter draft, publish/link/merge/reject poster candidate)',
  })
  @ApiParam({ name: 'id', description: 'Action item ID' })
  async resolveActionItem(
    @Param('id') id: string,
    @Body() dto: ResolveAgentActionItemDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    const profile = await this.userService.syncFromToken(user);
    return this.supervisorService.resolveActionItem(id, dto, profile.id);
  }

  @Post('missions/report')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiOperation({
    summary:
      'Ingest live mission telemetry, progress trace events, and staged PR action items from Frankfurt Mission Runner',
  })
  async reportMissionTelemetry(@Body() dto: ReportMissionTelemetryDto) {
    return this.supervisorService.recordMissionReport(dto);
  }

  @Post(':agentKey/steer')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary: 'Send a bounded steering instruction or operator note to an agent',
  })
  @ApiParam({
    name: 'agentKey',
    description: 'Canonical agent key (e.g. firenze, venezia, frankfurt)',
  })
  async steerAgent(
    @Param('agentKey') agentKey: string,
    @Body() dto: SteerAgentDto,
    @CurrentUser() user: DecodedIdToken,
  ) {
    return this.supervisorService.steerAgent(
      agentKey,
      dto,
      user?.uid || 'admin',
    );
  }

  @Get('ops/runs')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'List durable persisted agent_runs with ordered events and approval requests',
  })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'missionKey', required: false, type: String })
  async listOpsRuns(
    @Query('limit') limitRaw?: string,
    @Query('status') statusRaw?: string,
    @Query('missionKey') missionKey?: string,
  ) {
    if (!this.agentOpsPersistence) {
      return [];
    }

    let limit: number | undefined;
    if (limitRaw !== undefined && limitRaw.trim() !== '') {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new BadRequestException('limit must be a positive integer.');
      }
      limit = parsed;
    }

    let status: z.infer<typeof AgentRunStatusSchema> | undefined;
    if (statusRaw !== undefined && statusRaw.trim() !== '') {
      const parsed = AgentRunStatusSchema.safeParse(statusRaw.trim());
      if (!parsed.success) {
        throw new BadRequestException(`Invalid agent run status: ${statusRaw}`);
      }
      status = parsed.data;
    }

    return this.agentOpsPersistence.listRuns({
      limit,
      status,
      missionKey: missionKey?.trim() || undefined,
      includeRelations: true,
    });
  }

  @Get('ops/approvals')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'List pending and recent durable agent_approval_requests for HITL review',
  })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  async listOpsApprovals(
    @Query('status') statusRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('offset') offsetRaw?: string,
  ) {
    if (!this.agentOpsPersistence) {
      return [];
    }

    let status: z.infer<typeof AgentApprovalStatusSchema> | undefined;
    if (statusRaw !== undefined && statusRaw.trim() !== '') {
      const parsed = AgentApprovalStatusSchema.safeParse(statusRaw.trim());
      if (!parsed.success) {
        throw new BadRequestException(`Invalid approval status: ${statusRaw}`);
      }
      status = parsed.data;
    }

    let limit: number | undefined;
    if (limitRaw !== undefined && limitRaw.trim() !== '') {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new BadRequestException('limit must be a positive integer.');
      }
      limit = parsed;
    }

    let offset: number | undefined;
    if (offsetRaw !== undefined && offsetRaw.trim() !== '') {
      const parsed = Number(offsetRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new BadRequestException('offset must be a non-negative integer.');
      }
      offset = parsed;
    }

    return this.agentOpsPersistence.listApprovalRequests({
      status,
      limit,
      offset,
    });
  }

  @Post('ops/approvals/:id/resolve')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Resolve a durable agent_approval_request and transition its parent agent_run when all approvals are decided',
  })
  @ApiParam({ name: 'id', description: 'AgentApprovalRequest UUID' })
  async resolveOpsApproval(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @CurrentUser() user: DecodedIdToken,
  ) {
    if (!this.agentOpsPersistence) {
      throw new BadRequestException('AgentOpsPersistenceService unavailable.');
    }

    const parsed = ResolveAgentOpsApprovalBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid approval resolution payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const profile = await this.userService.syncFromToken(user);
    return this.agentOpsPersistence.resolveApprovalAndAdvanceRun(id, {
      status: parsed.data.status,
      decidedByUserId: profile.id,
      decisionNote: parsed.data.decisionNote?.trim() || null,
    });
  }

  @Post('ops/runs/:id/replay')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Queue a child replay run from a prior agent_run, preserving succeeded checkpoints before fromStepKey',
  })
  @ApiParam({ name: 'id', description: 'Parent AgentRun UUID' })
  async replayOpsRun(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @CurrentUser() user: DecodedIdToken,
  ) {
    if (!this.workflowRunnerService) {
      throw new BadRequestException('WorkflowRunnerService unavailable.');
    }

    const parsed = ReplayWorkflowRunBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid workflow replay payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    if (!this.workflowTasksDispatcher) {
      throw new ServiceUnavailableException(
        'Workflow task dispatch unavailable.',
      );
    }
    this.workflowTasksDispatcher.assertConfigured();
    const profile = await this.userService.syncFromToken(user);
    const childRun = await this.workflowRunnerService.replayRun(id, {
      fromStepKey: parsed.data.fromStepKey,
      dryRun: parsed.data.dryRun,
      initiatedByUserId: profile.id,
      initiatedByPrincipal: user?.email ?? user?.uid ?? null,
    });
    await this.workflowTasksDispatcher.dispatchRun(childRun.id);
    return childRun;
  }

  @Sse('stream')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiOperation({
    summary:
      'Server-Sent Events (SSE) stream for live agent state transitions and tool call traces',
  })
  streamEvents(): Observable<MessageEvent> {
    return this.supervisorService.getStream();
  }
}
