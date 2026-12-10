import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { FirebaseAuthGuard } from '../../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../../auth/guards/admin-email.guard';
import { SchedulerOrAdminGuard } from '../../auth/guards/scheduler-or-admin.guard';
import { UserService } from '../users/user.service';
import { AgentOpsPersistenceService } from './agent-ops-persistence.service';
import { AgentSupervisorController } from './agent-supervisor.controller';
import { AgentSupervisorService } from './agent-supervisor.service';
import { WorkflowRunnerService } from './workflow-runner.service';
import { WorkflowTasksDispatcherService } from './workflow-tasks-dispatcher.service';

describe('AgentSupervisorController', () => {
  let controller: AgentSupervisorController;
  let userService: { syncFromToken: jest.Mock };
  let workflowRunnerService: { replayRun: jest.Mock };
  let dispatcher: { assertConfigured: jest.Mock; dispatchRun: jest.Mock };
  let agentOpsPersistence: {
    listRuns: jest.Mock;
    listApprovalRequests: jest.Mock;
    resolveApprovalAndAdvanceRun: jest.Mock;
  };

  beforeEach(async () => {
    userService = {
      syncFromToken: jest.fn().mockResolvedValue({ id: 42 }),
    };
    workflowRunnerService = {
      replayRun: jest.fn(),
    };
    dispatcher = { assertConfigured: jest.fn(), dispatchRun: jest.fn() };
    agentOpsPersistence = {
      listRuns: jest.fn().mockResolvedValue([]),
      listApprovalRequests: jest.fn().mockResolvedValue([]),
      resolveApprovalAndAdvanceRun: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AgentSupervisorController],
      providers: [
        {
          provide: AgentSupervisorService,
          useValue: {},
        },
        {
          provide: UserService,
          useValue: userService,
        },
        {
          provide: AgentOpsPersistenceService,
          useValue: agentOpsPersistence,
        },
        {
          provide: WorkflowRunnerService,
          useValue: workflowRunnerService,
        },
        { provide: WorkflowTasksDispatcherService, useValue: dispatcher },
      ],
    })
      .overrideGuard(FirebaseAuthGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .overrideGuard(AdminEmailGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .overrideGuard(SchedulerOrAdminGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .compile();

    controller = module.get<AgentSupervisorController>(
      AgentSupervisorController,
    );
  });

  describe('replayOpsRun', () => {
    const parentId = '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e';
    const adminToken = {
      uid: 'firebase-uid-1',
      email: 'evan@ezvibes.io',
    } as DecodedIdToken;

    it('dispatches the child before returning a successful replay', async () => {
      const childRun = {
        id: '9f96ce70-4e5a-4b95-a2f0-5197825d1e2f',
        parentRunId: parentId,
        status: 'queued',
      };
      workflowRunnerService.replayRun.mockResolvedValue(childRun);

      const result = await controller.replayOpsRun(
        parentId,
        { fromStepKey: 'normalize_events', dryRun: true },
        adminToken,
      );

      expect(userService.syncFromToken).toHaveBeenCalledWith(adminToken);
      expect(workflowRunnerService.replayRun).toHaveBeenCalledWith(parentId, {
        fromStepKey: 'normalize_events',
        dryRun: true,
        initiatedByUserId: 42,
        initiatedByPrincipal: 'evan@ezvibes.io',
      });
      expect(dispatcher.dispatchRun).toHaveBeenCalledWith(childRun.id);
      expect(result).toBe(childRun);
    });

    it('does not persist a replay when dispatch is unconfigured', async () => {
      dispatcher.assertConfigured.mockImplementation(() => {
        throw new ServiceUnavailableException();
      });

      await expect(
        controller.replayOpsRun(parentId, {}, adminToken),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(workflowRunnerService.replayRun).not.toHaveBeenCalled();
    });

    it('does not report success if enqueue fails', async () => {
      workflowRunnerService.replayRun.mockResolvedValue({ id: 'child-run' });
      dispatcher.dispatchRun.mockRejectedValue(
        new ServiceUnavailableException(),
      );
      await expect(
        controller.replayOpsRun(parentId, {}, adminToken),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(dispatcher.dispatchRun).toHaveBeenCalledWith('child-run');
    });

    it('rejects strict-schema violations with BadRequestException', async () => {
      await expect(
        controller.replayOpsRun(
          parentId,
          { fromStepKey: 'normalize_events', extraField: 'nope' },
          adminToken,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(workflowRunnerService.replayRun).not.toHaveBeenCalled();
    });
  });
});
