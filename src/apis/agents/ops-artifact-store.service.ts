import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';
import { ArtifactRef, ArtifactRefSchema } from '../../contracts';

const SAFE_PATH_SEGMENT_REGEX = /^[a-zA-Z0-9._-]+$/;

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
        : (JSON.stringify(this.canonicalize(payload, new WeakSet<object>())) ??
          'null');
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
    const kind = this.validatePathSegment(input.kind, 'kind', 64);
    const windowKey = this.validatePathSegment(
      input.windowKey,
      'windowKey',
      64,
    );
    const runId = this.validatePathSegment(input.runId, 'runId', 128);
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

  private validatePathSegment(
    raw: string,
    fieldName: string,
    maxLength: number,
  ): string {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new BadRequestException(
        `Invalid ops artifact ${fieldName}: segment must be a non-empty string.`,
      );
    }
    if (
      raw.length > maxLength ||
      raw === '.' ||
      raw.includes('..') ||
      !SAFE_PATH_SEGMENT_REGEX.test(raw)
    ) {
      throw new BadRequestException(
        `Invalid ops artifact ${fieldName} "${raw}": allowed characters are [a-zA-Z0-9._-] without path traversal or whitespace.`,
      );
    }
    return raw;
  }

  private canonicalize(value: unknown, seen: WeakSet<object>): unknown {
    if (value === null || value === undefined || typeof value !== 'object') {
      return value;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (seen.has(value)) {
      return '[CIRCULAR]';
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => this.canonicalize(item, seen));
      }
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[key] = this.canonicalize(
          (value as Record<string, unknown>)[key],
          seen,
        );
      }
      return sorted;
    } finally {
      seen.delete(value);
    }
  }
}
