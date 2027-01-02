import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { safeHref, safeExternalHref, safeEvidencePath } from '../../site/src/lib/safe-url.mjs';
import {
  clearMarketIrCache,
  loadSnapshot,
  loadEvidenceMap,
  getToolBySlug,
  getProofData,
  getPositioningData,
  getToolsWithPress,
} from '../../site/src/lib/marketir/loader.mjs';
import {
  createCatalogIndex,
  resolveLatestReleaseIndexed,
  findRelatedByTagIndex,
} from '../../site/src/lib/catalog.mjs';
import { resolveProjectLatestRelease } from '../../scripts/lib/project-releases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIST = path.join(REPO_ROOT, 'site', 'dist');

describe('safeHref / safeExternalHref / safeEvidencePath', () => {
  it('accepts valid https and http URLs', () => {
    assert.equal(safeHref('https://github.com/mcp-tool-shop-org/foo'), 'https://github.com/mcp-tool-shop-org/foo');
    assert.equal(safeHref('http://example.com'), 'http://example.com/');
    assert.equal(safeHref('  https://example.com/a?b=1#frag  '), 'https://example.com/a?b=1#frag');
    assert.equal(safeExternalHref('https://mcptoolshop.com/tools/'), 'https://mcptoolshop.com/tools/');
  });

  it('rejects dangerous protocols and bypass encodings', () => {
    const bad = [
      'javascript:void(0)',
      'JaVaScRiPt:alert(1)',
      '  javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'java\r\nscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.com/path',
      '/\\evil.com/path',
      'httpfoo://example.com',
      'not a url',
      '',
      '   ',
      null,
      undefined,
    ];
    for (const value of bad) {
      assert.equal(safeHref(value), undefined, `expected undefined for ${JSON.stringify(value)}`);
      assert.equal(
        safeHref(value, { allowRelative: true }),
        undefined,
        `expected undefined (allowRelative:true) for ${JSON.stringify(value)}`,
      );
    }
  });

  it('handles root-relative paths only when allowRelative is true', () => {
    assert.equal(safeHref('/tools/foo/'), undefined);
    assert.equal(safeHref('/tools/foo/', { allowRelative: true }), '/tools/foo/');
    assert.equal(safeHref('/presskit/foo/?v=1#top', { allowRelative: true }), '/presskit/foo/?v=1#top');
    assert.equal(safeHref('//evil.com', { allowRelative: true }), undefined);
  });

  it('sanitizes MarketIR evidence paths safely', () => {
    assert.equal(safeEvidencePath('evidence/demo.png'), '/marketir/evidence/demo.png');
    assert.equal(safeEvidencePath('a/b/my shot.png'), '/marketir/evidence/my%20shot.png');
    assert.equal(safeEvidencePath('..'), undefined);
    assert.equal(safeEvidencePath('.'), undefined);
    assert.equal(safeEvidencePath(''), undefined);
    assert.equal(safeEvidencePath(null), undefined);
  });
});

describe('MarketIR loader caching', () => {
  const originalCwd = process.cwd();
  const originalReadFileSync = fs.readFileSync;
  let tmpDir;

  beforeEach(() => {
    clearMarketIrCache();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpt-marketir-test-'));
    process.chdir(tmpDir);
  });

  afterEach(() => {
    fs.readFileSync = originalReadFileSync;
    process.chdir(originalCwd);
    clearMarketIrCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('negative-caches missing snapshot and tool files across 100 calls', () => {
    const counts = new Map();
    fs.readFileSync = function patchedRead(filePath, ...args) {
      const key = path.resolve(String(filePath));
      counts.set(key, (counts.get(key) || 0) + 1);
      return originalReadFileSync.call(this, filePath, ...args);
    };

    for (let i = 0; i < 100; i++) {
      assert.equal(loadSnapshot(), null);
      assert.equal(getToolBySlug('nonexistent-tool'), null);
      assert.equal(getProofData('nonexistent-tool'), null);
      assert.equal(getPositioningData('nonexistent-tool'), null);
      assert.equal(loadEvidenceMap().size, 0);
      assert.deepEqual(getToolsWithPress(), []);
    }

    assert.ok(counts.size > 0, 'expected at least one attempted read');
    for (const [filePath, count] of counts.entries()) {
      assert.ok(count <= 1, `expected <= 1 read for missing file ${filePath}, got ${count}`);
    }
  });

  it('caches existing JSON files across 100 calls and respects clearMarketIrCache()', () => {
    const marketirDir = path.join(tmpDir, 'src', 'data', 'marketir');
    fs.mkdirSync(path.join(marketirDir, 'data', 'tools'), { recursive: true });
    fs.mkdirSync(path.join(marketirDir, 'manifests'), { recursive: true });

    fs.writeFileSync(
      path.join(marketirDir, 'marketir.snapshot.json'),
      JSON.stringify({ lockSha256: 'abc123def456', fetchedAt: '2026-12-01T00:00:00Z' }),
    );
    fs.writeFileSync(
      path.join(marketirDir, 'manifests', 'evidence.manifest.json'),
      JSON.stringify({ entries: [{ id: 'ev.demo.v1', type: 'link', url: 'https://example.com' }] }),
    );
    fs.writeFileSync(
      path.join(marketirDir, 'data', 'tools', 'demo.json'),
      JSON.stringify({
        name: 'Demo',
        positioning: { oneLiner: 'One liner' },
        claims: [{ id: 'c1', statement: 'Works', status: 'proven', evidenceRefs: ['ev.demo.v1'] }],
        press: { quotes: [] },
      }),
    );
    fs.writeFileSync(
      path.join(marketirDir, 'data', 'marketing.index.json'),
      JSON.stringify({ tools: [{ ref: 'tools/demo.json' }] }),
    );

    const counts = new Map();
    fs.readFileSync = function patchedRead(filePath, ...args) {
      const key = path.resolve(String(filePath));
      counts.set(key, (counts.get(key) || 0) + 1);
      return originalReadFileSync.call(this, filePath, ...args);
    };

    for (let i = 0; i < 100; i++) {
      assert.equal(loadSnapshot().lockSha256, 'abc123def456');
      assert.equal(getProofData('demo').proven.length, 1);
      assert.equal(getPositioningData('demo').oneLiner, 'One liner');
      assert.equal(getToolsWithPress().length, 1);
    }

    for (const [filePath, count] of counts.entries()) {
      assert.equal(count, 1, `expected exactly 1 read for ${filePath}, got ${count}`);
    }

    clearMarketIrCache();
    loadSnapshot();
    const snapshotKey = path.resolve(marketirDir, 'marketir.snapshot.json');
    assert.equal(counts.get(snapshotKey), 2, 'expected re-read after clearMarketIrCache()');
  });
});

describe('catalog index lookups', () => {
  it('matches resolveProjectLatestRelease and preserves related ordering', () => {
    const projects = [
      { repo: 'alpha', tags: ['mcp', 'cli'], latestRelease: { tag: 'v1.0.0', publishedAt: '2026-01-01T00:00:00Z', url: 'https://github.com/org/alpha/releases/v1.0.0' } },
      { repo: 'beta', tags: ['cli'] },
      { repo: 'gamma', tags: ['mcp'] },
      { repo: 'delta', tags: ['mcp', 'cli'] },
    ];
    const releases = [
      { repo: 'Alpha', tag: 'v2.0.0', publishedAt: '2026-06-01T00:00:00Z', url: 'https://github.com/org/alpha/releases/v2.0.0' },
      { repo: 'beta', tag: 'v0.5.0', publishedAt: '2026-05-01T00:00:00Z', url: 'https://github.com/org/beta/releases/v0.5.0' },
    ];
    const ecosystem = {
      repos: [{ name: 'gamma', releases: 1, latest_release: 'v0.1.0 (2026-02-01)' }],
    };

    const index = createCatalogIndex({ projects, proofs: [], releases, ecosystem });
    for (const p of projects) {
      assert.deepEqual(
        resolveLatestReleaseIndexed(p, index),
        resolveProjectLatestRelease(p, releases, ecosystem),
      );
    }

    const related = findRelatedByTagIndex(projects[0], index, 3).map((p) => p.repo);
    assert.deepEqual(related, ['beta', 'gamma', 'delta']);
  });
});

describe('built site HTML safety, payload size, and a11y', () => {
  const toolsHtmlPath = path.join(SITE_DIST, 'tools', 'index.html');
  const targetsHtmlPath = path.join(SITE_DIST, 'lab', 'targets', 'index.html');

  it('has built /tools/index.html without duplicated data-* attrs or unsafe hrefs', (t) => {
    if (!fs.existsSync(toolsHtmlPath)) {
      t.skip('site/dist/tools/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(toolsHtmlPath, 'utf8');
    const bytes = Buffer.byteLength(html, 'utf8');

    assert.ok(bytes < 175283, `expected /tools/ HTML < 175283 B, got ${bytes} B`);
    assert.doesNotMatch(html, /\bhref\s*=\s*["']\s*(javascript|data|vbscript):/i);
    assert.doesNotMatch(html, /\bdata-(name|desc|lang|kind|stability|lane|area|eco|featured|stars|updated|tags)=/);
    assert.match(html, /<script type="application\/json" id="tools-index-data">/);
    assert.match(html, /id="enable-slash-shortcut"/);
    assert.match(html, /Ctrl K/);
  });

  it('has built /lab/targets/index.html without eager detail rows, inline detail JSON bloat, scoped cid bloat, or invalid ARIA', (t) => {
    if (!fs.existsSync(targetsHtmlPath)) {
      t.skip('site/dist/lab/targets/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(targetsHtmlPath, 'utf8');
    const bytes = Buffer.byteLength(html, 'utf8');

    assert.ok(bytes < 95000, `expected /lab/targets/ HTML << 113476 B (< 95000 B), got ${bytes} B`);
    assert.doesNotMatch(html, /\bhref\s*=\s*["']\s*(javascript|data|vbscript):/i);
    assert.doesNotMatch(html, /<tr class="detail-row"/);
    assert.doesNotMatch(html, /id="targets-detail-data"/);
    assert.match(html, /<caption class="sr-only">/);
    assert.match(html, /<th scope="col">/);
    assert.match(html, /class="expand-btn"[^>]*data-detail-id="detail-[^"]*"[^>]*aria-expanded="false"/);
    assert.doesNotMatch(html, /class="expand-btn"[^>]*aria-controls="detail-/);
    assert.doesNotMatch(html, /<tr[^>]*data-astro-cid-/);
    assert.doesNotMatch(html, /<td[^>]*data-astro-cid-/);
  });

  it('contains zero javascript:/data:/vbscript: hrefs across built dist HTML', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const unsafe = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && entry.name.endsWith('.html')) {
          const content = fs.readFileSync(full, 'utf8');
          if (/\bhref\s*=\s*["']\s*(javascript|data|vbscript):/i.test(content)) {
            unsafe.push(path.relative(SITE_DIST, full));
          }
        }
      }
    };
    walk(SITE_DIST);
    assert.deepEqual(unsafe, [], `found unsafe href protocols in: ${unsafe.join(', ')}`);
  });
});
