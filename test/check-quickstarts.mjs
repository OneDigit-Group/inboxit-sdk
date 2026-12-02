import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run this through npm run test:quickstarts.');
for (const name of ['INBOXIT_API_ORIGIN', 'INBOXIT_AGENT_ORIGIN', 'TEST_APP_ORIGIN']) {
  const url = new URL(process.env[name] ?? 'missing');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), `${name} must be loopback.`);
}
assert.ok(process.env.INBOXIT_UNASSIGNED_INBOX_ID, 'Configure an unassigned inbox for the access check.');

function run(args, cwd, { capture = false, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd, env, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    });
    let stdout = '';
    child.stdout?.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`Local quickstart check failed with exit code ${code}.`));
    });
  });
}

const tempParent = await realpath(tmpdir());
const consumer = await mkdtemp(join(tempParent, 'inboxit-sdk-'));
try {
  const packed = await run([npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', consumer],
    root, { capture: true });
  const [{ filename, files }] = JSON.parse(packed);
  assert.ok(files.some(({ path }) => path === 'dist/index.js'));
  assert.ok(files.some(({ path }) => path === 'dist/index.d.ts'));
  assert.ok(files.every(({ path }) => /^(dist\/|package\.json$|README\.md$|LICENSE$)/.test(path)));
  await writeFile(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  await cp(join(root, 'examples'), join(consumer, 'examples'), { recursive: true });
  await run([npm, 'install', '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund',
    join(consumer, filename), '@playwright/test@1.65.2'], consumer);

  await run(['node_modules/@playwright/test/cli.js', 'test', '--config', 'examples/playwright/playwright.config.mjs'],
    consumer);
  await run(['examples/agents-read.mjs'], consumer);
  const first = JSON.parse(await run(['examples/verify-email.mjs'], consumer, { capture: true }));
  const replay = JSON.parse(await run(['examples/verify-email.mjs'], consumer, { capture: true }));
  assert.equal(first.status, 'domain_configured');
  assert.match(first.explanation, /mailbox is unconfirmed/);
  assert.equal(first.creditsCharged, 1);
  assert.equal(replay.creditsCharged, 0);
  assert.equal(first.creditsRemaining, replay.creditsRemaining);
  console.log(`Address check returned ${first.status}. First charge ${first.creditsCharged}, replay charge ${replay.creditsCharged}.`);
} finally {
  // Resolve the generated directory before recursively removing it on Windows.
  assert.equal(dirname(await realpath(consumer)), tempParent);
  await rm(consumer, { recursive: true, force: true });
}
