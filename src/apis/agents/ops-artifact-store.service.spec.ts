import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GcsStorageLike, OpsArtifactStore } from './ops-artifact-store.service';

describe('OpsArtifactStore', () => {
  it('falls back cleanly to structured DB JSON reference with deterministic SHA-256 when OPS_ARTIFACTS_BUCKET is unset', async () => {
    const config = {
      get: jest.fn(() => undefined),
    } as unknown as ConfigService;
    const store = new OpsArtifactStore(config);

    const a = await store.persistArtifact({
      runId: 'run-1',
      windowKey: '2026-04-21',
      kind: 'editorial_pack',
      payload: { b: 2, a: 1 },
    });
    const b = await store.persistArtifact({
      runId: 'run-1',
      windowKey: '2026-04-21',
      kind: 'editorial_pack',
      payload: { a: 1, b: 2 },
    });

    expect(a.storageBackend).toBe('db_fallback');
    expect(a.ref.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(a.ref.sha256).toBe(b.ref.sha256);
    expect(a.ref.uri).toContain(
      `db://agent_runs/run-1/artifacts/2026-04-21/editorial_pack-${a.ref.sha256.slice(0, 12)}`,
    );
    expect(a.inlinePayload).toEqual({ b: 2, a: 1 });
  });

  it('writes SHA-256 artifact to GCS when OPS_ARTIFACTS_BUCKET is configured', async () => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'OPS_ARTIFACTS_BUCKET' ? 'nido-ops-artifacts-dev' : undefined,
      ),
    } as unknown as ConfigService;
    const store = new OpsArtifactStore(config);

    const save = jest.fn().mockResolvedValue(undefined);
    const file = jest.fn(() => ({ save }));
    const bucket = jest.fn(() => ({ file }));
    store.setStorageClientForTesting({ bucket } as unknown as GcsStorageLike);

    const persisted = await store.persistArtifact({
      runId: 'run-2',
      windowKey: '2026-04-21',
      kind: 'change_digest',
      payload: { pendingAdditions: 3 },
    });

    expect(persisted.storageBackend).toBe('gcs');
    expect(persisted.inlinePayload).toBeUndefined();
    expect(persisted.ref.uri).toMatch(
      /^gs:\/\/nido-ops-artifacts-dev\/ops-artifacts\/2026-04-21\/run-2\/change_digest-[a-f0-9]{12}\.json$/,
    );
    expect(bucket).toHaveBeenCalledWith('nido-ops-artifacts-dev');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('falls back to DB JSON if GCS write fails', async () => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'OPS_ARTIFACTS_BUCKET' ? 'nido-ops-artifacts-dev' : undefined,
      ),
    } as unknown as ConfigService;
    const store = new OpsArtifactStore(config);
    store.setStorageClientForTesting({
      bucket: () => ({
        file: () => ({
          save: jest.fn().mockRejectedValue(new Error('GCS permission denied')),
        }),
      }),
    });

    const persisted = await store.persistArtifact({
      runId: 'run-3',
      windowKey: '2026-04-21',
      kind: 'prior_week_rundown',
      payload: { ok: true },
    });

    expect(persisted.storageBackend).toBe('db_fallback');
    expect(persisted.ref.uri).toContain('db://agent_runs/run-3/artifacts/');
    expect(persisted.inlinePayload).toEqual({ ok: true });
  });

  it('rejects path traversal, slashes, backslashes, and whitespace in windowKey, runId, and kind', async () => {
    const store = new OpsArtifactStore();

    await expect(
      store.persistArtifact({
        runId: 'run-1',
        windowKey: '../etc/passwd',
        kind: 'editorial_pack',
        payload: {},
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      store.persistArtifact({
        runId: 'run/nested',
        windowKey: '2026-04-21',
        kind: 'editorial_pack',
        payload: {},
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      store.persistArtifact({
        runId: 'run-1',
        windowKey: '2026-04-21',
        kind: 'bad\\kind',
        payload: {},
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      store.persistArtifact({
        runId: 'run with space',
        windowKey: '2026-04-21',
        kind: 'editorial_pack',
        payload: {},
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('handles undefined and circular objects safely in computeSha256', () => {
    const store = new OpsArtifactStore();

    const undefResult = store.computeSha256(undefined);
    expect(undefResult.serialized).toBe('null');
    expect(undefResult.sha256).toMatch(/^[a-f0-9]{64}$/);

    const circular: Record<string, unknown> = { name: 'ops' };
    circular.self = circular;
    const circResult = store.computeSha256(circular);
    expect(circResult.serialized).toContain('[CIRCULAR]');
    expect(circResult.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
