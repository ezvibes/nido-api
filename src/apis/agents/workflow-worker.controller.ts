import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { GoogleOidcGuard } from '../../auth/guards/google-oidc.guard';
import { WorkflowWorkerPayloadSchema } from '../../contracts';
import { WorkflowRunnerService } from './workflow-runner.service';

@Controller('internal/workflows')
export class WorkflowWorkerController {
  private readonly logger = new Logger(WorkflowWorkerController.name);

  constructor(private readonly workflowRunnerService: WorkflowRunnerService) {}

  @Post('execute-step')
  @UseGuards(GoogleOidcGuard)
  @HttpCode(HttpStatus.OK)
  async executeStep(@Body() body: unknown) {
    const parsed = WorkflowWorkerPayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid workflow worker payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const { runId, fromStepKey, dryRun } = parsed.data;

    try {
      const result = await this.workflowRunnerService.claimAndExecuteRun(
        runId,
        {
          fromStepKey,
          dryRun,
        },
      );

      return {
        success: !result.terminalFailure,
        runId: result.run.id,
        status: result.run.status,
        skipped: Boolean(result.skipped),
        terminalFailure: Boolean(result.terminalFailure),
        stepsExecuted: result.stepsExecuted,
        stepsSkipped: result.stepsSkipped,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Retryable error executing workflow run ${runId}: ${msg}`,
      );
      throw new InternalServerErrorException(
        `Retryable workflow execution error for run ${runId}: ${msg}`,
      );
    }
  }
}
