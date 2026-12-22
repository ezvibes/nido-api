import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';
import { ArtifactRef, ArtifactRefSchema } from '../../contracts';

export interface PersistOpsArtifactInput {
  runId: string;
  windowKey: string;
  kind: string;
  payload: unknown;
}

export interface PersistedOpsArtifact {
  ref: ArtifactRef;
  storageBackend: 'gcs' | 'db_fallback';
  inlinePayload?: unknown;
}

export interface GcsBucketFileLike {
  save(
    data: string | Buffer,
    options?: { contentType?: string; resumable?: boolean },
  ): Promise<void>;
}

export interface GcsStorageLike {
  bucket(name: string): {
    file(path: string): GcsBucketFileLike;
  };
}

@Injectable()
export class OpsArtifactStore {
  private readonly logger = new Logger(OpsArtifactStore.name);
  private gcsClient: GcsStorageLike | null = null;

  constructor(
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  /**
   * Allows tests to inject a mock GCS storage client without live GCP calls.
   */
  setStorageClientForTesting(client: GcsStorageLike | null): void {
    this.gcsClient = client;
  }

  computeSha256(payload: unknown): { serialized: string; sha256: string } {
    const serialized =
      typeof payload === 'string'
        ? payload
        : JSON.stringify(this.canonicalize(payload));
    const sha256 = createHash('sha256')
      .update(serialized, 'utf8')
      .digest('hex');
    return { serialized, sha256 };
  }

  /**
   * Persists a SHA-256 addressed artifact to GCS when `OPS_ARTIFACTS_BUCKET` is configured,
   * or falls back cleanly to a structured DB JSON reference (`agent_runs.outputSummary`) in dev/local.
   */
  async persistArtifact(
    input: PersistOpsArtifactInput,
  ): Promise<PersistedOpsArtifact> {
    const kind = input.kind.trim().slice(0, 64) || 'artifact';
    const windowKey = input.windowKey.trim() || 'unscoped';
    const runId = input.runId.trim() || 'manual';
    const retrievedAt = new Date().toISOString();
    const { serialized, sha256 } = this.computeSha256(input.payload);
    const shortHash = sha256.slice(0, 12);

    const bucketName = this.configService
      ?.get<string>('OPS_ARTIFACTS_BUCKET')
      ?.trim();

    if (bucketName) {
      const objectPath = `ops-artifacts/${windowKey}/${runId}/${kind}-${shortHash}.json`;
      try {
        const client =
          this.gcsClient ?? (new Storage() as unknown as GcsStorageLike);
        this.gcsClient = client;
        await client.bucket(bucketName).file(objectPath).save(serialized, {
          contentType: 'application/json; charset=utf-8',
          resumable: false,
        });

        const ref = ArtifactRefSchema.parse({
          kind,
          uri: `gs://${bucketName}/${objectPath}`,
          sha256,
          retrievedAt,
        });

        return {
          ref,
          storageBackend: 'gcs',
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `GCS artifact write to gs://${bucketName}/${objectPath} failed (${message}); falling back to structured DB JSON.`,
        );
      }
    }

    const ref = ArtifactRefSchema.parse({
      kind,
      uri: `db://agent_runs/${runId}/artifacts/${windowKey}/${kind}-${shortHash}`,
      sha256,
      retrievedAt,
    });

    return {
      ref,
      storageBackend: 'db_fallback',
      inlinePayload: input.payload,
    };
  }

  private canonicalize(value: unknown): unknown {
    if (value === null || value === undefined || typeof value !== 'object') {
      return value;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.canonicalize(item));
    }
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = this.canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
}
