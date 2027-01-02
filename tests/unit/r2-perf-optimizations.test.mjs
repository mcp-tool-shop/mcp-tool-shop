import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  MARKETIR_FETCH_CONCURRENCY,
  mapWithConcurrency,
  fetchMarketirFiles,
  fetchEvidenceArtifacts,
} from '../../scripts/fetch-marketir.mjs';
import {
  DEFAULT_CONCURRENCY as SMOKE_CONCURRENCY,
  COMMITTED,
  CI_GENERATED,
  checkRoute,
  runSmokeTest,
} from '../../scripts/smoke-test.mjs';
import {
  DEFAULT_CONCURRENCY as README_CONCURRENCY,
  FETCH_TIMEOUT_MS,
  fetchWithRetry,
  auditReadmeQueue,
} from '../../scripts/gen-readme-health.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIST = path.join(REPO_ROOT, 'site', 'dist');

describe('[d9dfe507] fetch-marketir bounded concurrency', () => {
  it('fetches lockfile JSON entries concurrently with bounded pool and deterministic order', async () => {
    let active = 0;
    let maxActive = 0;
    const entries = Array.from({ length: 14 }, (_, i) => ({
      entry: { path: `marketing/data/tools/tool-${i}.json` },
      localRel: `data/tools/tool-${i}.json`,
    }));

    const start = Date.now();
    const fetched = await fetchMarketirFiles(entries, {
      concurrency: MARKETIR_FETCH_CONCURRENCY,
      onLog: () => {},
      fetchTextImpl: async (remotePath) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return JSON.stringify({ path: remotePath });
      },
    });
    const elapsed = Date.now() - start;

    assert.equal(fetched.size, 14);
    assert.ok(maxActive >= 2 && maxActive <= MARKETIR_FETCH_CONCURRENCY, `maxActive=${maxActive}`);
    assert.ok(elapsed < 14 * 25, `expected concurrent speedup over serial 350ms, got ${elapsed}ms`);
    assert.deepEqual(
      [...fetched.keys()],
      entries.map((e) => e.entry.path),
    );
  });

  it('fetches evidence binary artifacts concurrently and computes hashes deterministically', async () => {
    let active = 0;
    let maxActive = 0;
    const evidence = [
      { entry: { id: 'link-only' }, outPath: null },
      ...Array.from({ length: 8 }, (_, i) => ({
        entry: { id: `ev-${i}`, path: `evidence/ev-${i}.bin`, sha256: 'unused-here' },
        outPath: path.join(REPO_ROOT, 'tmp', `ev-${i}.bin`),
      })),
    ];

    const out = await fetchEvidenceArtifacts(evidence, {
      concurrency: 4,
      onLog: () => {},
      fetchBinaryImpl: async (remotePath) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return Buffer.from(remotePath, 'utf8');
      },
    });

    assert.equal(out.length, 8);
    assert.ok(maxActive >= 2 && maxActive <= 4, `maxActive=${maxActive}`);
    assert.deepEqual(
      out.map((r) => r.entry.id),
      Array.from({ length: 8 }, (_, i) => `ev-${i}`),
    );
    for (const item of out) {
      assert.match(item.actualHash, /^[0-9a-f]{64}$/);
    }
  });

  it('handles empty arrays cleanly in mapWithConcurrency', async () => {
    assert.deepEqual(await mapWithConcurrency([], 6, async (x) => x), []);
  });
});

describe('[65662ea8] smoke-test HEAD requests, concurrency, and single /_build.json fetch', () => {
  it('uses HEAD for status-only checks and falls back to GET on 405', async () => {
    const methods = [];
    const mockFetch = async (url, opts) => {
      methods.push(`${opts.method} ${url}`);
      if (url.endsWith('/only-get') && opts.method === 'HEAD') {
        return new Response(null, { status: 405 });
      }
      return new Response(null, { status: 200 });
    };

    const okHead = await checkRoute({ url: '/ok', expect: 200, label: 'ok' }, {
      base: 'https://example.test',
      fetchImpl: mockFetch,
    });
    assert.equal(okHead.ok, true);

    const fallback = await checkRoute({ url: '/only-get', expect: 200, label: 'only-get' }, {
      base: 'https://example.test',
      fetchImpl: mockFetch,
    });
    assert.equal(fallback.ok, true);
    assert.deepEqual(methods, [
      'HEAD https://example.test/ok',
      'HEAD https://example.test/only-get',
      'GET https://example.test/only-get',
    ]);
  });

  it('runs --all checks concurrently and fetches /_build.json exactly once', async () => {
    let active = 0;
    let maxActive = 0;
    const calls = [];
    const logs = [];
    const start = Date.now();
    const res = await runSmokeTest({
      base: 'https://example.test',
      includeGenerated: true,
      concurrency: SMOKE_CONCURRENCY,
      log: (m) => logs.push(m),
      warn: () => {},
      error: (m) => logs.push(m),
      now: () => Date.parse('2026-12-29T12:00:00Z'),
      fetchImpl: async (url, opts) => {
        calls.push({ url, method: opts.method });
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        if (url.endsWith('/_build.json')) {
          return new Response(
            JSON.stringify({ commit: 'abc1234', builtAt: '2026-12-29T10:00:00Z', projects: 115 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(null, { status: 200 });
      },
    });
    const elapsed = Date.now() - start;

    assert.equal(res.failed, 0);
    assert.equal(res.total, COMMITTED.length + CI_GENERATED.length);
    assert.ok(maxActive >= 2 && maxActive <= SMOKE_CONCURRENCY, `maxActive=${maxActive}`);
    assert.ok(elapsed < res.total * 15, `expected concurrent speedup, got ${elapsed}ms`);

    const buildCalls = calls.filter((c) => c.url.endsWith('/_build.json'));
    assert.equal(buildCalls.length, 1, `expected /_build.json fetched once, got ${buildCalls.length}`);
    assert.equal(buildCalls[0].method, 'GET');

    const headCalls = calls.filter((c) => !c.url.endsWith('/_build.json'));
    assert.ok(headCalls.every((c) => c.method === 'HEAD'), 'non-metadata routes should use HEAD');
    assert.ok(logs.some((l) => l.includes('commit abc1234, 2h old, 115 projects')));
  });
});

describe('[ead2539c] gen-readme-health concurrency and rate-limit backoff', () => {
  it('audits queue concurrently without fixed per-repo serial sleep', async () => {
    let active = 0;
    let maxActive = 0;
    const sleeps = [];
    const queue = Array.from({ length: 12 }, (_, i) => ({ repo: `repo-${i}` }));

    const start = Date.now();
    const { results, checkCounter } = await auditReadmeQueue(queue, {
      concurrency: README_CONCURRENCY,
      timeoutMs: FETCH_TIMEOUT_MS,
      sleepImpl: async (ms) => { sleeps.push(ms); },
      warn: () => {},
      fetchImpl: async (url) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        if (url.includes('/repo-3/main/')) return new Response('not found', { status: 404 });
        return new Response('# Tool\n## Install\nnpm i x\n## Usage\n```sh\nx\n```\nMIT license', { status: 200 });
      },
    });
    const elapsed = Date.now() - start;

    assert.equal(checkCounter, 12);
    assert.equal(results.length, 12);
    assert.ok(maxActive >= 2 && maxActive <= README_CONCURRENCY, `maxActive=${maxActive}`);
    assert.equal(sleeps.length, 0, 'should not sleep unconditionally when no rate limit or error');
    assert.ok(elapsed < 12 * 20, `expected concurrent speedup, got ${elapsed}ms`);
    assert.ok(results.every((r) => r.checkStatus === 'ok'));
  });

  it('backs off on HTTP 429 using Retry-After header', async () => {
    const sleeps = [];
    let calls = 0;
    const res = await fetchWithRetry('https://example.test/README.md', {
      retries: 1,
      sleepImpl: async (ms) => { sleeps.push(ms); },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          return new Response('rate limited', { status: 429, headers: { 'retry-after': '2' } });
        }
        return new Response('ok body', { status: 200 });
      },
    });
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.deepEqual(sleeps, [2000]);
  });

  it('backs off on HTTP 403 when x-ratelimit-remaining is 0', async () => {
    const sleeps = [];
    let calls = 0;
    const res = await fetchWithRetry('https://example.test/README.md', {
      retries: 1,
      now: () => 1_700_000_000_000,
      sleepImpl: async (ms) => { sleeps.push(ms); },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          return new Response('forbidden', {
            status: 403,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(1_700_000_003),
            },
          });
        }
        return new Response('recovered', { status: 200 });
      },
    });
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.deepEqual(sleeps, [3000]);
  });
});

describe('[cb26607c] conditional sharp install preflight in workflows', () => {
  it('supports --count and --check without loading sharp', () => {
    const countOut = execFileSync(process.execPath, ['scripts/gen-placeholders.mjs', '--count'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.match(countOut, /^\d+$/);
  });

  it('gates sharp install and placeholder generation behind missing-count check in both workflows', () => {
    for (const rel of ['.github/workflows/daily-refresh.yml', '.github/workflows/screenshots-weekly.yml']) {
      const yml = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.match(yml, /id:\s*placeholders_check/);
      assert.match(yml, /node scripts\/gen-placeholders\.mjs --count/);
      assert.match(yml, /if:\s*steps\.placeholders_check\.outputs\.needed == 'true'[\s\S]*?npm install sharp --no-save/);
      assert.match(yml, /uses:\s*actions\/checkout@[0-9a-f]{40}/);
      assert.match(yml, /uses:\s*actions\/setup-node@[0-9a-f]{40}/);
    }
  });
});

describe('[1ab06ead][7ab66cb5][1a2f27f3] built HTML and newsletter chunking checks', () => {
  it('eliminates data-astro-cid-* bloat on review, audit, releases, and health pages', (t) => {
    const targets = [
      'review/index.html',
      'lab/audit/index.html',
      'releases/index.html',
      'lab/health/index.html',
    ];
    if (!targets.every((rel) => fs.existsSync(path.join(SITE_DIST, rel)))) {
      t.skip('site/dist not built yet');
      return;
    }
    for (const rel of targets) {
      const html = fs.readFileSync(path.join(SITE_DIST, rel), 'utf8');
      assert.doesNotMatch(html, /class="(review-card|field-row|graduated-row|table-row|release-entry|queue-row)"[^>]*data-astro-cid-/);
    }
    const reviewBytes = Buffer.byteLength(fs.readFileSync(path.join(SITE_DIST, 'review/index.html'), 'utf8'));
    assert.ok(reviewBytes < 140000, `expected /review/ < 140000 B (down from ~188 KB), got ${reviewBytes} B`);
  });

  it('trims homepage hidden DOM, moves interactive JSON to external asset, and ships bundled module scripts', (t) => {
    const homePath = path.join(SITE_DIST, 'index.html');
    const dataPath = path.join(SITE_DIST, 'data', 'home-interactive.json');
    if (!fs.existsSync(homePath)) {
      t.skip('site/dist/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(homePath, 'utf8');
    const bytes = Buffer.byteLength(html, 'utf8');
    assert.ok(bytes < 45000, `expected / HTML < 45000 B (down from ~60.5 KB), got ${bytes} B`);
    const releaseChips = html.match(/class="release-chip"/g) || [];
    assert.equal(releaseChips.length, 6, `expected only 6 SSR release chips, got ${releaseChips.length}`);
    const areaPanels = html.match(/class="area-panel"/g) || [];
    assert.equal(areaPanels.length, 1, `expected only 1 SSR area panel, got ${areaPanels.length}`);
    assert.doesNotMatch(html, /id="home-releases-data"/);
    assert.doesNotMatch(html, /id="home-areas-data"/);
    assert.doesNotMatch(html, /id="mcpt-workbench-data"/);
    assert.doesNotMatch(html, /initHomeInteractiveSections/);
    assert.match(html, /aria-controls="area-panel"/);

    assert.ok(fs.existsSync(dataPath), 'missing built /data/home-interactive.json');
    const payload = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    assert.ok(Array.isArray(payload.paths) && payload.paths.length > 0, 'missing paths in home-interactive.json');
    assert.ok(Array.isArray(payload.releases) && payload.releases.length > 6, 'missing releases in home-interactive.json');
    assert.ok(payload.areas && Object.keys(payload.areas).length > 0, 'missing lazy areas in home-interactive.json');
    for (const [repo, tool] of Object.entries(payload.tools)) {
      assert.equal(tool.language, undefined, `unused language field present on ${repo}`);
      assert.equal(tool.ecosystem, undefined, `unused ecosystem field present on ${repo}`);
      assert.equal(tool.package, undefined, `unused package field present on ${repo}`);
      assert.equal(tool.repo, undefined, `redundant repo field present on ${repo}`);
    }
  });

  it('code-splits NewsletterInteractive into separate dynamic widget chunks', (t) => {
    const newsPath = path.join(SITE_DIST, 'newsletter/index.html');
    if (!fs.existsSync(newsPath)) {
      t.skip('site/dist/newsletter/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(newsPath, 'utf8');
    const astroDir = path.join(SITE_DIST, '_astro');
    const jsFiles = fs.readdirSync(astroDir).filter((f) => f.endsWith('.js'));
    assert.ok(
      jsFiles.some((f) => f.includes('coin-market')),
      `expected separate coin-market chunk in _astro: ${jsFiles.join(', ')}`,
    );
    assert.ok(
      jsFiles.some((f) => f.includes('one-slip')),
      `expected separate one-slip chunk in _astro: ${jsFiles.join(', ')}`,
    );
    assert.ok(
      jsFiles.some((f) => f.includes('working-set')),
      `expected separate working-set chunk in _astro: ${jsFiles.join(', ')}`,
    );
    const scriptMatch = html.match(/<script type="module" src="(\/_astro\/[^"]+\.js)"><\/script>/);
    if (scriptMatch) {
      const entrySize = fs.statSync(path.join(SITE_DIST, scriptMatch[1].slice(1))).size;
      assert.ok(entrySize < 5000, `expected tiny newsletter entry chunk (<5 KB), got ${entrySize} B`);
    }
  });
});
