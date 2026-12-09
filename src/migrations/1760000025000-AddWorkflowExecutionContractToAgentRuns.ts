import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWorkflowExecutionContractToAgentRuns1760000025000 implements MigrationInterface {
  name = 'AddWorkflowExecutionContractToAgentRuns1760000025000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "agent_runs"
        ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(192) NULL,
        ADD COLUMN IF NOT EXISTS "workflow_version" varchar(16) NOT NULL DEFAULT 'v1',
        ADD COLUMN IF NOT EXISTS "trigger_type" varchar(24) NOT NULL DEFAULT 'manual',
        ADD COLUMN IF NOT EXISTS "window_key" varchar(64) NULL,
        ADD COLUMN IF NOT EXISTS "executor_type" varchar(24) NOT NULL DEFAULT 'deterministic',
        ADD COLUMN IF NOT EXISTS "ai_invoked" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "initiated_by_principal" varchar(160) NULL,
        ADD COLUMN IF NOT EXISTS "current_step_key" varchar(64) NULL,
        ADD COLUMN IF NOT EXISTS "step_checkpoints" jsonb NOT NULL DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS "attempt_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "max_attempts" integer NOT NULL DEFAULT 3,
        ADD COLUMN IF NOT EXISTS "deadline_at" timestamptz NULL,
        ADD COLUMN IF NOT EXISTS "lease_owner" varchar(128) NULL,
        ADD COLUMN IF NOT EXISTS "lease_expires_at" timestamptz NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_agent_runs_trigger_type'
        ) THEN
          ALTER TABLE "agent_runs"
            ADD CONSTRAINT "CHK_agent_runs_trigger_type"
            CHECK ("trigger_type" IN ('cron', 'manual', 'webhook', 'event'));
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_agent_runs_executor_type'
        ) THEN
          ALTER TABLE "agent_runs"
            ADD CONSTRAINT "CHK_agent_runs_executor_type"
            CHECK ("executor_type" IN ('deterministic', 'hybrid', 'agent'));
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_agent_runs_idempotency_key"
      ON "agent_runs" ("idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_agent_runs_idempotency_key"`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_runs" DROP CONSTRAINT IF EXISTS "CHK_agent_runs_executor_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_runs" DROP CONSTRAINT IF EXISTS "CHK_agent_runs_trigger_type"`,
    );
    await queryRunner.query(`
      ALTER TABLE "agent_runs"
        DROP COLUMN IF EXISTS "lease_expires_at",
        DROP COLUMN IF EXISTS "lease_owner",
        DROP COLUMN IF EXISTS "deadline_at",
        DROP COLUMN IF EXISTS "max_attempts",
        DROP COLUMN IF EXISTS "attempt_count",
        DROP COLUMN IF EXISTS "step_checkpoints",
        DROP COLUMN IF EXISTS "current_step_key",
        DROP COLUMN IF EXISTS "initiated_by_principal",
        DROP COLUMN IF EXISTS "ai_invoked",
        DROP COLUMN IF EXISTS "executor_type",
        DROP COLUMN IF EXISTS "window_key",
        DROP COLUMN IF EXISTS "trigger_type",
        DROP COLUMN IF EXISTS "workflow_version",
        DROP COLUMN IF EXISTS "idempotency_key"
    `);
  }
}
