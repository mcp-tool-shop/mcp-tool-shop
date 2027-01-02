import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_SRC = path.join(REPO_ROOT, 'site', 'src');
const SITE_DIST = path.join(REPO_ROOT, 'site', 'dist');

const readSrc = (rel) => fs.readFileSync(path.join(SITE_SRC, rel), 'utf8');

describe('[f2baa22e] Homepage and review pages wrap commands and names without ellipsis clipping', () => {
  it('removes single-line ellipsis truncation from .area-inline-cmd and .grad-name', () => {
    const home = readSrc('pages/index.astro');
    const cmdRule = home.match(/\.home-page\s+\.area-inline-cmd\s*\{([^}]*)\}/);
    assert.ok(cmdRule, 'missing .area-inline-cmd CSS rule');
    assert.doesNotMatch(cmdRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(cmdRule[1], /white-space:\s*nowrap/);
    assert.match(cmdRule[1], /overflow-wrap:\s*anywhere/);

    const review = readSrc('pages/review.astro');
    const gradRule = review.match(/\.review-page\s+\.grad-name\s*\{([^}]*)\}/);
    assert.ok(gradRule, 'missing .grad-name CSS rule');
    assert.doesNotMatch(gradRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(gradRule[1], /white-space:\s*nowrap/);
    assert.match(gradRule[1], /overflow-wrap:\s*anywhere/);
  });
});

describe('[c5100b91] Valid WAI-ARIA 1.2 semantics on HomeWorkbench and lab targets', () => {
  it('removes roleless aria-label on #wb-stack-count and adds role="group" on #wb-chip-tray', () => {
    const wb = readSrc('components/HomeWorkbench.astro');
    const countTag = wb.match(/<span[^>]*id="wb-stack-count"[^>]*>/);
    assert.ok(countTag, 'missing #wb-stack-count');
    assert.doesNotMatch(countTag[0], /\baria-label=/);
    assert.match(wb, /id="wb-stack-count-label"/);

    const trayTag = wb.match(/<div[^>]*id="wb-chip-tray"[^>]*>/);
    assert.ok(trayTag, 'missing #wb-chip-tray');
    assert.match(trayTag[0], /\brole="group"/);
    assert.match(trayTag[0], /\baria-label="Selected tools in your stack"/);
  });

  it('omits dangling aria-controls on collapsed lab/targets expand buttons until expanded', () => {
    const src = readSrc('pages/lab/targets.astro');
    assert.match(src, /class="expand-btn"[\s\S]*?data-detail-id=\{detailId\}/);
    assert.doesNotMatch(src, /class="expand-btn"[\s\S]*?aria-controls=\{`detail-/);
    assert.match(src, /btn\.setAttribute\('aria-controls',\s*detailId\)/);
    assert.match(src, /btn\.removeAttribute\('aria-controls'\)/);
  });

  it('emits valid workbench ARIA in built homepage HTML', (t) => {
    const homeHtmlPath = path.join(SITE_DIST, 'index.html');
    if (!fs.existsSync(homeHtmlPath)) {
      t.skip('site/dist/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(homeHtmlPath, 'utf8');
    const countTag = html.match(/<span[^>]*id="wb-stack-count"[^>]*>/);
    assert.ok(countTag, 'missing #wb-stack-count in dist');
    assert.doesNotMatch(countTag[0], /\baria-label=/);
    assert.match(html, /<div[^>]*id="wb-chip-tray"[^>]*role="group"[^>]*aria-label="Selected tools in your stack"/);
  });
});

describe('[9c42f2bf] Tool detail, 404, and signals pages wrap descriptions without clipping', () => {
  it('removes single-line ellipsis clipping on .related-desc, .popular-desc, and .target-cell', () => {
    const tool = readSrc('pages/tools/[slug].astro');
    const relRule = tool.match(/\.related-desc\s*\{([^}]*)\}/);
    assert.ok(relRule, 'missing .related-desc rule');
    assert.doesNotMatch(relRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(relRule[1], /white-space:\s*nowrap/);
    assert.match(relRule[1], /overflow-wrap:\s*anywhere/);

    const p404 = readSrc('pages/404.astro');
    const popRule = p404.match(/\.popular-desc\s*\{([^}]*)\}/);
    assert.ok(popRule, 'missing .popular-desc rule');
    assert.doesNotMatch(popRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(popRule[1], /white-space:\s*nowrap/);
    assert.match(popRule[1], /overflow-wrap:\s*anywhere/);

    const signals = readSrc('pages/lab/signals.astro');
    const targetRule = signals.match(/\.target-cell\s*\{([^}]*)\}/);
    assert.ok(targetRule, 'missing .target-cell rule');
    assert.doesNotMatch(targetRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(targetRule[1], /white-space:\s*nowrap/);
    assert.match(targetRule[1], /overflow-wrap:\s*anywhere/);
  });
});

describe('[62c0517f] Live status announcements across all newsletter widgets and telemetry-export', () => {
  it('wires announceFor in every interactive newsletter widget module', () => {
    const widgets = [
      'coin-market.ts',
      'one-slip.ts',
      'forgetting-curve.ts',
      'jury.ts',
      'poison.ts',
      'ship-it.ts',
      'tie.ts',
    ];
    for (const file of widgets) {
      const src = readSrc(`scripts/newsletter/${file}`);
      assert.match(src, /\bannounceFor\b/, `${file} missing announceFor import/usage`);
      const calls = src.match(/announceFor\s*\(\s*root\s*,/g) || [];
      assert.ok(calls.length >= 1, `${file} must call announceFor(root, ...) on interaction`);
    }
    const oneSlip = readSrc('scripts/newsletter/one-slip.ts');
    const oneSlipCalls = oneSlip.match(/announceFor\s*\(\s*root\s*,/g) || [];
    assert.ok(oneSlipCalls.length >= 2, 'one-slip.ts must announce both strategy switch and round slip');
  });

  it('adds polite status live region on lab/telemetry-export for download and buffer clear', () => {
    const src = readSrc('pages/lab/telemetry-export.astro');
    assert.match(src, /id="telemetry-export-status"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(src, /announceStatus\(/);
  });
});

describe('[a3b66de2] Lab tables preserve mobile column headers and name focusable regions', () => {
  it('replaces display:none thead with visually-hidden header and data-label pseudo-labels on mobile', () => {
    for (const [rel, wrapperCls, headerCls, rowCls] of [
      ['pages/lab/audit/index.astro', 'audit-table', 'table-header', 'table-row'],
      ['pages/lab/health/index.astro', 'fix-queue', 'queue-header', 'queue-row'],
    ]) {
      const src = readSrc(rel);
      assert.match(src, new RegExp(`class="${wrapperCls}"[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="[^"]+"`));
      assert.doesNotMatch(src, new RegExp(`\\.${headerCls}\\s*\\{\\s*display:\\s*none`));
      assert.match(src, new RegExp(`\\.${rowCls}\\s+td::before\\s*\\{[^}]*content:\\s*attr\\(data-label\\)`));
      assert.match(src, /data-label="/);
    }
  });
});

describe('[44033ff2] Card links include tool-scoped programmatic context', () => {
  it('adds descriptive aria-label to generic GitHub, Tool page, Docs, Handbook, and release tag links', () => {
    const review = readSrc('pages/review.astro');
    assert.match(review, /aria-label=\{`GitHub repository for \$\{toolName\}`\}/);
    assert.match(review, /aria-label=\{`Tool page for \$\{project\.name \|\| repo\}`\}/);
    assert.match(review, /aria-label=\{`Latest release for \$\{toolName\}`\}/);

    const wb = readSrc('components/HomeWorkbench.astro');
    assert.match(wb, /aria-label=\{`Docs for \$\{tool\.name\}`\}/);
    assert.match(wb, /docs\.setAttribute\('aria-label',\s*`Docs for \$\{tool\.name\}`\)/);

    const home = readSrc('pages/index.astro');
    assert.match(home, /aria-label=\{`Handbook for \$\{repo\.name\}`\}/);

    const releases = readSrc('pages/releases/index.astro');
    assert.match(releases, /aria-label=\{`\$\{rel\.toolName\} \$\{rel\.tag\} release on GitHub`\}/);
  });
});

describe('[93d6d768] Homepage release chips wrap cleanly at 200% zoom', () => {
  it('allows .release-chip to wrap and removes ellipsis truncation from .release-chip-name', () => {
    const home = readSrc('pages/index.astro');
    const chipRule = home.match(/\.home-page\s+\.release-chip\s*\{([^}]*)\}/);
    assert.ok(chipRule, 'missing .release-chip rule');
    assert.match(chipRule[1], /flex-wrap:\s*wrap/);

    const nameRule = home.match(/\.home-page\s+\.release-chip-name\s*\{([^}]*)\}/);
    assert.ok(nameRule, 'missing .release-chip-name rule');
    assert.doesNotMatch(nameRule[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(nameRule[1], /white-space:\s*nowrap/);
    assert.match(nameRule[1], /overflow-wrap:\s*anywhere/);
  });
});

describe('[cd5b8d2f] Pulse dashboard unclips content on 200% text resize and spacing', () => {
  it('removes fixed 600px grid height, panel overflow clipping, and fixed 72px bar-label truncation', () => {
    const pulse = readSrc('pages/pulse.astro');
    const gridRule = pulse.match(/\.dashboard-grid\s*\{([^}]*)\}/);
    assert.ok(gridRule, 'missing .dashboard-grid rule');
    assert.match(gridRule[1], /min-height:\s*600px/);
    assert.match(gridRule[1], /height:\s*auto/);

    const panelRule = pulse.match(/\.panel\s*\{([^}]*)\}/);
    assert.ok(panelRule, 'missing .panel rule');
    assert.match(panelRule[1], /overflow:\s*visible/);

    const barLabel = pulse.match(/\.bar-label\s*\{([^}]*)\}/);
    assert.ok(barLabel, 'missing .bar-label rule');
    assert.doesNotMatch(barLabel[1], /text-overflow:\s*ellipsis/);
    assert.doesNotMatch(barLabel[1], /white-space:\s*nowrap/);
  });
});

describe('[474db5bd] Lab audit and health search placeholders meet contrast', () => {
  it('defines explicit ::placeholder color using --c-text-muted on both lab search inputs', () => {
    for (const rel of ['pages/lab/audit/index.astro', 'pages/lab/health/index.astro']) {
      const src = readSrc(rel);
      assert.match(src, /\.search-input::placeholder\s*\{[^}]*color:\s*var\(--c-text-muted\)/);
      assert.match(src, /\.search-input::placeholder\s*\{[^}]*opacity:\s*1/);
    }
  });
});

describe('[b48cf32c] Table and inline links retain resting underlines and distinct link color', () => {
  it('underlines table and inline links in global.css and colors .repo-link distinctly on lab/health', () => {
    const css = readSrc('styles/global.css');
    for (const sel of ['td a', 'th a', '.see-all', '.wb-docs-link', '.review-links a', '.grad-name', '.area-inline-title', '.release-tool']) {
      assert.ok(css.includes(sel), `global.css missing resting underline selector ${sel}`);
    }
    const health = readSrc('pages/lab/health/index.astro');
    const linkRule = health.match(/\.health-page\s+\.repo-link\s*\{([^}]*)\}/);
    assert.ok(linkRule, 'missing .health-page .repo-link rule');
    assert.doesNotMatch(linkRule[1], /text-decoration:\s*none/);
    assert.match(linkRule[1], /text-decoration:\s*underline/);
    assert.match(linkRule[1], /color:\s*#60a5fa/);
  });
});

describe('[a9635ca7] Start page expanded cards fit 320px viewport without overflow', () => {
  it('constrains flex card widths and wraps .stack-tool-install commands', () => {
    const start = readSrc('pages/start.astro');
    const cardRule = start.match(/\.stack-card\s*\{([^}]*)\}/);
    assert.ok(cardRule, 'missing .stack-card rule');
    assert.match(cardRule[1], /min-width:\s*0/);
    assert.match(cardRule[1], /max-width:\s*100%/);

    const installRule = start.match(/\.stack-tool-install\s*\{([^}]*)\}/);
    assert.ok(installRule, 'missing .stack-tool-install rule');
    assert.match(installRule[1], /white-space:\s*pre-wrap/);
    assert.match(installRule[1], /overflow-wrap:\s*anywhere/);
    assert.match(installRule[1], /max-width:\s*100%/);
  });
});

describe('[f2c59aab] Interactive cards, chips, and tabs meet WCAG 1.4.11 non-text contrast', () => {
  it('uses --color-border-interactive and high-contrast active tab borders across storefront and lab', () => {
    assert.match(readSrc('pages/index.astro'), /\.release-chip\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(readSrc('components/HomeWorkbench.astro'), /\.wb-output-tabs\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(readSrc('components/HomeWorkbench.astro'), /\.wb-output-tab\.is-active\s*\{[^}]*border-color:\s*var\(--color-accent\)/);
    assert.match(readSrc('pages/lab/index.astro'), /\.card\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
    assert.match(readSrc('pages/releases/index.astro'), /\.release-tag\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(readSrc('pages/tools/[slug].astro'), /\.related-item\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
  });
});

describe('[a4dbf7e4][7b3346f3][e4a8f075] Homepage and targets performance optimizations', () => {
  it('removes inline parser-blocking script and inline JSON blobs from index.astro and HomeWorkbench.astro', () => {
    const home = readSrc('pages/index.astro');
    assert.doesNotMatch(home, /<script\s+is:inline\b/);
    assert.doesNotMatch(home, /id="home-releases-data"/);
    assert.doesNotMatch(home, /id="home-areas-data"/);
    assert.match(home, /import '\.\.\/scripts\/home-interactive'/);

    const wb = readSrc('components/HomeWorkbench.astro');
    assert.doesNotMatch(wb, /id="mcpt-workbench-data"/);
    assert.match(wb, /loadHomeInteractiveData/);

    const targets = readSrc('pages/lab/targets.astro');
    assert.doesNotMatch(targets, /id="targets-detail-data"/);
    assert.match(targets, /\/targets\/\$\{encodeURIComponent\(slug\)\}\/targets\.json/);
  });

  it('emits deduplicated /data/home-interactive.json and removes inline scripts from built homepage', (t) => {
    const homeHtmlPath = path.join(SITE_DIST, 'index.html');
    const dataPath = path.join(SITE_DIST, 'data', 'home-interactive.json');
    if (!fs.existsSync(homeHtmlPath)) {
      t.skip('site/dist/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(homeHtmlPath, 'utf8');
    assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc=)[^>]*>/i, 'built homepage must not ship inline <script> blocks');
    assert.ok(fs.existsSync(dataPath), 'missing built site/dist/data/home-interactive.json');

    const payload = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    for (const [areaId, area] of Object.entries(payload.areas)) {
      for (const tuple of area.i) {
        assert.equal(tuple.length, 4, `area ${areaId} item should deduplicate name/install via tools map (4-tuple)`);
        assert.ok(payload.tools[tuple[0]], `area ${areaId} repo ${tuple[0]} missing from tools map`);
      }
    }
  });
});
