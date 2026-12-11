import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const script = new URL('./run-rdu-mission.sh', import.meta.url);

function dispatch(input) {
  const dir = mkdtempSync(join(tmpdir(), 'nido-rdu-dispatch-'));
  try {
    const capture = join(dir, 'args.json');
    writeFileSync(
      join(dir, 'npm'),
      `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.CAPTURE, JSON.stringify(process.argv.slice(2)));\n`,
      { mode: 0o755 },
    );
    const result = spawnSync('bash', [script.pathname], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        CAPTURE: capture,
        ISSUE_NUM: '242',
        TASK_PROMPT: '',
        DRY_RUN: 'false',
        ...input,
      },
      encoding: 'utf8',
    });
    return {
      ...result,
      args:
        result.status === 0 ? JSON.parse(readFileSync(capture, 'utf8')) : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('passes multiline shell-sensitive prompts as one literal argument', () => {
  const prompt =
    'Implement #242; do not merge. "Quoted" and \'single\'\n$(exit 91) `exit 92` $HOME & | > *';
  const result = dispatch({ TASK_PROMPT: prompt });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.args, [
    'run',
    'dev:rdu',
    '--',
    '--issue',
    '242',
    '--task',
    prompt,
  ]);
});

test('omits absent prompts for label dispatch', () => {
  assert.deepEqual(dispatch({}).args, [
    'run',
    'dev:rdu',
    '--',
    '--issue',
    '242',
  ]);
});

test('adds dry-run as a separate argument', () => {
  assert.deepEqual(
    dispatch({ TASK_PROMPT: 'small task', DRY_RUN: 'true' }).args,
    [
      'run',
      'dev:rdu',
      '--',
      '--issue',
      '242',
      '--task',
      'small task',
      '--dry-run',
    ],
  );
});

test('rejects malformed issue numbers and dry-run values', () => {
  for (const input of [
    { ISSUE_NUM: '' },
    { ISSUE_NUM: '242; exit 0' },
    { ISSUE_NUM: '0' },
    { DRY_RUN: 'yes' },
  ]) {
    assert.notEqual(dispatch(input).status, 0);
  }
});

test('workflow binds inputs through environment instead of shell interpolation', () => {
  const workflow = readFileSync(
    new URL('../workflows/rdu-mission.yml', import.meta.url),
    'utf8',
  );
  assert.ok(workflow.includes("TASK_PROMPT: ${{ inputs.task_prompt || '' }}"));
  assert.ok(workflow.includes('run: bash .github/scripts/run-rdu-mission.sh'));
  assert.ok(!workflow.includes('TASK_FLAG='));
});
