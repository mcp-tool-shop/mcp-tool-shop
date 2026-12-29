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
const readNewsletterSrc = () => {
  const parts = [readSrc('components/NewsletterInteractive.astro')];
  const modDir = path.join(SITE_SRC, 'scripts', 'newsletter');
  if (fs.existsSync(modDir)) {
    for (const file of fs.readdirSync(modDir).sort()) {
      if (file.endsWith('.ts') || file.endsWith('.js')) {
        parts.push(fs.readFileSync(path.join(modDir, file), 'utf8'));
      }
    }
  }
  return parts.join('\n');
};

function walkFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, ext, out);
    else if (entry.isFile() && entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

describe('[4f6ac557] Pulse graph single-pointer and keyboard node controls', () => {
  it('makes #connection-graph focusable with keyboard handlers and single-pointer buttons', () => {
    const src = readSrc('pages/pulse.astro');
    assert.match(src, /id="connection-graph"[\s\S]*?tabindex="0"[\s\S]*?role="application"/);
    assert.match(src, /aria-describedby="pulse-graph-help"/);
    for (const id of [
      'pulse-prev-node',
      'pulse-next-node',
      'pulse-nudge-left',
      'pulse-nudge-up',
      'pulse-nudge-down',
      'pulse-nudge-right',
      'pulse-reset-nodes',
    ]) {
      assert.match(src, new RegExp(`id="${id}"`), `missing single-pointer control #${id}`);
    }
    assert.match(src, /addEventListener\('keydown'/);
    assert.match(src, /ArrowLeft/);
    assert.match(src, /ArrowRight/);
    assert.match(src, /ArrowUp/);
    assert.match(src, /ArrowDown/);
    assert.match(src, /e\.key === 'Home'/);
  });

  it('renders keyboard-accessible graph and controls in built /pulse/', (t) => {
    const pulseHtml = path.join(SITE_DIST, 'pulse', 'index.html');
    if (!fs.existsSync(pulseHtml)) { t.skip('site/dist/pulse/index.html not built yet'); return; }
    const html = fs.readFileSync(pulseHtml, 'utf8');
    assert.match(html, /<canvas[^>]*id="connection-graph"[^>]*tabindex="0"[^>]*role="application"/);
    assert.match(html, /id="pulse-nudge-left"/);
    assert.match(html, /id="pulse-reset-nodes"/);
  });
});

describe('[a09a5801] Non-color status indicators in NewsletterInteractive and lab/health', () => {
  it('renders visible glyphs/patterns in all four NewsletterInteractive widgets', () => {
    const src = readNewsletterSrc();
    // working-set cells: pattern + glyphs
    assert.match(src, /\.nw-cell\.fault\s*\{[^}]*repeating-linear-gradient/);
    assert.match(src, /faulted\.has\(id\)\s*\?\s*'!'\s*:\s*id\.startsWith\('f'\)\s*\?\s*'✓'\s*:\s*'·'/);
    // needle tries: glyphs + labels
    assert.match(src, /hit\s*\?\s*'✓'\s*:\s*'×'/);
    // ship-it & jury games: glyphs + labels
    assert.match(src, /g === 'hit'\s*\?\s*'★'\s*:\s*g === 'mid'\s*\?\s*'•'\s*:\s*'×'/);
    assert.match(src, /'one judge'[\s\S]*?'J'/);
    // one-slip rounds: C/D + slip asterisk + dashed border
    assert.match(src, /\.nw-round\.d\s*\{[^}]*border-style:\s*dashed/);
    assert.match(src, /`\$\{m\}\$\{clickable && t === slip \? '\*' : ''\}`/);
  });

  it('adds visible checkmarks and border styles to lab/health badges and micro-checks', () => {
    const src = readSrc('pages/lab/health/index.astro');
    assert.match(src, /hasInstall \? '✓' : '–'/);
    assert.match(src, /hasUsage \? '✓' : '–'/);
    assert.match(src, /hasDocsLink \? '✓' : '–'/);
    assert.match(src, /hasLicense \? '✓' : '–'/);
    assert.match(src, /\.chk\.no\s*\{[^}]*border-style:\s*dashed/);
    assert.match(src, /severity === 'success' \? '✓ '/);
  });

  it('renders check/dash glyphs in built /lab/health/', (t) => {
    const healthHtml = path.join(SITE_DIST, 'lab', 'health', 'index.html');
    if (!fs.existsSync(healthHtml)) { t.skip('site/dist/lab/health/index.html not built yet'); return; }
    const html = fs.readFileSync(healthHtml, 'utf8');
    assert.match(html, /class="chk (yes|no)"[^>]*>[IUDL]<span aria-hidden="true"[^>]*>(✓|–)<\/span>/);
  });
});

describe('[de48e54f] No role="region" misuse on inline install <code> snippets', () => {
  it('removes role="region" from inline install <code> in all source templates', () => {
    for (const rel of [
      'components/HomeWorkbench.astro',
      'components/TryItNow.astro',
      'pages/index.astro',
      'pages/tools/index.astro',
    ]) {
      const src = readSrc(rel);
      assert.doesNotMatch(src, /<code[^>]*role="region"/, `${rel} still puts role="region" on <code>`);
      assert.doesNotMatch(src, /cmd\.setAttribute\('role',\s*'region'\)/, `${rel} still sets role="region" on dynamic <code>`);
    }
  });

  it('emits zero <code role="region"> and unique region names on / and /tools/', (t) => {
    if (!fs.existsSync(SITE_DIST)) { t.skip('site/dist not built yet'); return; }
    const offenders = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (rel.startsWith('lab/clearance/') && rel.endsWith('/report.html')) continue;
      const html = fs.readFileSync(file, 'utf8');
      if (/<code\b[^>]*\brole\s*=\s*["']region["']/i.test(html)) {
        offenders.push(rel);
      }
    }
    assert.deepEqual(offenders, [], `built pages with <code role="region">: ${offenders.join(', ')}`);

    const homeHtml = fs.readFileSync(path.join(SITE_DIST, 'index.html'), 'utf8');
    const regionLabels = [...homeHtml.matchAll(/role="region"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(regionLabels).size, regionLabels.length, `duplicate region labels on /: ${regionLabels.join(', ')}`);
  });
});

describe('[c580ae05] Focus preservation in HomeWorkbench and NewsletterInteractive', () => {
  it('restores focus when removing chips, clearing stack, or disabling buttons in HomeWorkbench', () => {
    const src = readSrc('components/HomeWorkbench.astro');
    assert.match(src, /focusedChipIdx/);
    assert.match(src, /focusedClear/);
    assert.match(src, /remaining\[nextIdx\]\.focus\(\)/);
    assert.match(src, /focusFallback\(\)/);
    assert.match(src, /focusWasInGrid/);
  });

  it('restores focus on re-render/disable/hide in needle, quiz, bets, and one-slip', () => {
    const src = readNewsletterSrc();
    assert.match(src, /\(slots\.children\[pos\] as HTMLElement \| undefined\)\?\.focus\(\)/);
    assert.match(src, /if \(reason === 'answered'\) next\.focus\(\)/);
    assert.match(src, /else if \(reason === 'advance'\) btns\[0\]\?\.focus\(\)/);
    assert.match(src, /if \(locked\) resetBtn\.focus\(\)/);
    assert.match(src, /data-round-idx="\$\{focusRound\}"/);
  });
});

describe('[d89cfcfc] Live status roles on dynamic notices and copy handlers', () => {
  it('adds role="status" aria-live="polite" to #wb-notice and custom copy pages', () => {
    assert.match(readSrc('components/HomeWorkbench.astro'), /id="wb-notice"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(readSrc('pages/lab/control/index.astro'), /id="control-copy-status" role="status" aria-live="polite"/);
    assert.match(readSrc('pages/proof/[slug].astro'), /id="proof-copy-status" role="status" aria-live="polite"/);
    assert.match(readSrc('pages/promo/[week].astro'), /id="promo-copy-status" role="status" aria-live="polite"/);
    assert.match(readSrc('pages/tools/[slug].astro'), /getElementById\('site-copy-status'\)/);
  });

  it('renders status live regions in built HTML for /, /lab/control/, and any built /proof/* or /promo/*', (t) => {
    if (!fs.existsSync(SITE_DIST)) { t.skip('site/dist not built yet'); return; }
    assert.match(fs.readFileSync(path.join(SITE_DIST, 'index.html'), 'utf8'), /id="wb-notice"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(fs.readFileSync(path.join(SITE_DIST, 'lab', 'control', 'index.html'), 'utf8'), /id="control-copy-status"[^>]*role="status"[^>]*aria-live="polite"/);
    const proofFiles = walkFiles(path.join(SITE_DIST, 'proof'), '.html').filter((f) => !f.endsWith(path.join('proof', 'index.html')));
    for (const f of proofFiles) {
      assert.match(fs.readFileSync(f, 'utf8'), /id="proof-copy-status"[^>]*role="status"[^>]*aria-live="polite"/);
    }
    const promoDir = path.join(SITE_DIST, 'promo');
    const promoFiles = fs.existsSync(promoDir) ? walkFiles(promoDir, '.html') : [];
    for (const f of promoFiles) {
      assert.match(fs.readFileSync(f, 'utf8'), /id="promo-copy-status"[^>]*role="status"[^>]*aria-live="polite"/);
    }
  });
});

describe('[b54f53d8] Keyboard access for scrollable tables and code blocks', () => {
  it('adds tabindex="0" to all div.table-wrap, links-table-wrap, fix-queue, audit-table, and stack-tool-install', () => {
    const missing = [];
    for (const file of walkFiles(SITE_SRC, '.astro')) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/<div\b[^>]*\bclass="[^"]*\b(table-wrap|links-table-wrap|fix-queue|audit-table)\b[^"]*"[^>]*>/g)) {
        if (!/\btabindex="0"/.test(m[0])) missing.push(`${rel}: ${m[0]}`);
      }
      for (const m of text.matchAll(/<code\b[^>]*\bclass="[^"]*\bstack-tool-install\b[^"]*"[^>]*>/g)) {
        if (!/\btabindex="0"/.test(m[0])) missing.push(`${rel}: ${m[0]}`);
      }
    }
    assert.deepEqual(missing, [], `scrollable containers missing tabindex="0": ${missing.join(', ')}`);
  });

  it('verifies tabindex="0" on built /start/, /lab/signals/, /lab/worthy/, and all built table-wrap divs', (t) => {
    if (!fs.existsSync(SITE_DIST)) { t.skip('site/dist not built yet'); return; }
    const startHtml = fs.readFileSync(path.join(SITE_DIST, 'start', 'index.html'), 'utf8');
    const installs = [...startHtml.matchAll(/<code\b[^>]*class="[^"]*\bstack-tool-install\b[^"]*"[^>]*>/g)];
    assert.ok(installs.length > 0, 'expected stack-tool-install elements on /start/');
    for (const m of installs) assert.match(m[0], /tabindex="0"/);

    const missing = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (rel.startsWith('lab/clearance/') && rel.endsWith('/report.html')) continue;
      const html = fs.readFileSync(file, 'utf8');
      for (const m of html.matchAll(/<div\b[^>]*\bclass="[^"]*\btable-wrap\b[^"]*"[^>]*>/g)) {
        if (!/\btabindex="0"/.test(m[0])) missing.push(`${rel}: ${m[0]}`);
      }
    }
    assert.deepEqual(missing, [], `built table-wrap divs missing tabindex="0": ${missing.join(', ')}`);
  });
});

describe('[def9042f] Visible underlines on lab/queue and promo metadata links', () => {
  it('keeps underlines at rest on prose/table/provenance links in lab/queue and promo/[week]', () => {
    const queue = readSrc('pages/lab/queue.astro');
    for (const sel of ['.field-value a', '.targets-table td a', '.provenance a']) {
      const re = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
      const m = queue.match(re);
      assert.ok(m, `missing CSS rule for ${sel} in lab/queue.astro`);
      assert.doesNotMatch(m[1], /text-decoration:\s*none/, `${sel} removes link underline`);
      assert.match(m[1], /text-decoration:\s*underline/, `${sel} missing rest underline`);
    }
    const promo = readSrc('pages/promo/[week].astro');
    const vm = promo.match(/\.verify-meta a\s*\{([^}]*)\}/);
    assert.ok(vm, 'missing CSS rule for .verify-meta a in promo/[week].astro');
    assert.doesNotMatch(vm[1], /text-decoration:\s*none/);
    assert.match(vm[1], /text-decoration:\s*underline/);
  });
});

describe('[87c23208] WCAG 1.4.11 interactive control border contrast', () => {
  it('uses --color-border-interactive on secondary buttons, catalog search, and 3 lab dashboards', () => {
    assert.match(readSrc('styles/global.css'), /\.btn-secondary\s*\{[^}]*border-color:\s*var\(--color-border-interactive\)/);
    assert.match(readSrc('pages/tools/index.astro'), /\.search-input\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    for (const rel of ['pages/lab/health/index.astro', 'pages/lab/audit/index.astro']) {
      const src = readSrc(rel);
      assert.match(src, /--c-border-interactive:\s*var\(--color-border-interactive,\s*#768390\)/);
      assert.match(src, /\.search-input\s*\{[^}]*border:\s*1px solid var\(--c-border-interactive\)/);
      assert.match(src, /\.chip\s*\{[^}]*border:\s*1px solid var\(--c-border-interactive\)/);
    }
    const control = readSrc('pages/lab/control/index.astro');
    assert.match(control, /\.form-group select,\s*\.form-group input\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
  });
});
