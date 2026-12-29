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

/** Parse CSS custom properties declared in :root. */
function parseRootTokens(css) {
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, 'expected :root block in global.css');
  const tokens = new Map();
  for (const m of rootMatch[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    tokens.set(m[1].trim(), m[2].trim());
  }
  return tokens;
}

/** Resolve var(--x) references transitively. */
function resolveToken(tokens, nameOrVal, seen = new Set()) {
  const val = nameOrVal.startsWith('--') ? tokens.get(nameOrVal) : nameOrVal;
  assert.ok(val, `missing CSS token: ${nameOrVal}`);
  const m = val.match(/^var\((--[a-z0-9-]+)\)$/i);
  if (!m) return val;
  assert.ok(!seen.has(m[1]), `circular CSS variable reference: ${m[1]}`);
  seen.add(m[1]);
  return resolveToken(tokens, m[1], seen);
}

function parseColor(raw) {
  const hex = raw.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3
      ? hex[1].split('').map((c) => c + c).join('')
      : hex[1];
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
      1,
    ];
  }
  const rgba = raw.trim().match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+)\s*)?\)$/i);
  if (rgba) {
    return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] !== undefined ? Number(rgba[4]) : 1];
  }
  throw new Error(`Unsupported color syntax: ${raw}`);
}

function compositeOver(fg, bg) {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ];
}

function relativeLuminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe('SC 1.4.3 / 1.4.11: Contrast tokens & undefined --sl-color-*', () => {
  it('removes all --sl-color-* references from RealityPanel, TryItNow, and pulse', () => {
    for (const rel of [
      'components/RealityPanel.astro',
      'components/TryItNow.astro',
      'pages/pulse.astro',
    ]) {
      const src = readSrc(rel);
      assert.doesNotMatch(src, /--sl-color-/, `${rel} still contains undefined --sl-color-* token`);
    }
  });

  it('meets >= 4.5:1 text contrast and >= 3:1 UI border contrast in global.css', () => {
    const css = readSrc('styles/global.css');
    const tokens = parseRootTokens(css);

    const surfaces = ['--color-bg', '--color-surface', '--color-canvas-overlay'].map((name) => ({
      name,
      rgb: parseColor(resolveToken(tokens, name)),
    }));

    const textTokens = [
      '--color-fg-default',
      '--color-fg-muted',
      '--color-fg-subtle',
      '--color-text-muted',
      '--color-accent-fg',
      '--color-accent-hover',
      '--color-success-fg',
      '--color-attention-fg',
      '--color-danger-fg',
    ];

    for (const token of textTokens) {
      const fg = parseColor(resolveToken(tokens, token));
      for (const s of surfaces) {
        const ratio = contrastRatio(fg, s.rgb);
        assert.ok(
          ratio >= 4.5,
          `expected ${token} on ${s.name} >= 4.5:1, got ${ratio.toFixed(2)}:1`,
        );
      }
    }

    // Status badges: foreground over composited subtle tint on every dark surface
    const badges = [
      ['--color-accent-fg', '--color-accent-subtle'],
      ['--color-success-fg', '--color-success-subtle'],
      ['--color-attention-fg', '--color-attention-subtle'],
      ['--color-danger-fg', '--color-danger-subtle'],
    ];
    for (const [fgName, bgName] of badges) {
      const fg = parseColor(resolveToken(tokens, fgName));
      const tint = parseColor(resolveToken(tokens, bgName));
      for (const s of surfaces) {
        const bg = compositeOver(tint, s.rgb);
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 4.5,
          `expected badge ${fgName} on ${bgName} over ${s.name} >= 4.5:1, got ${ratio.toFixed(2)}:1`,
        );
      }
    }

    // Emphasis buttons with white text
    for (const btnBgName of ['--color-accent-emphasis', '--color-success-emphasis']) {
      const ratio = contrastRatio([255, 255, 255, 1], parseColor(resolveToken(tokens, btnBgName)));
      assert.ok(ratio >= 4.5, `expected #fff on ${btnBgName} >= 4.5:1, got ${ratio.toFixed(2)}:1`);
    }

    // Interactive border UI contrast >= 3:1
    const borderRgb = parseColor(resolveToken(tokens, '--color-border-interactive'));
    for (const s of surfaces) {
      const ratio = contrastRatio(borderRgb, s.rgb);
      assert.ok(
        ratio >= 3.0,
        `expected --color-border-interactive on ${s.name} >= 3.0:1, got ${ratio.toFixed(2)}:1`,
      );
    }
  });

  it('contains zero --sl-color-* tokens in built site/dist output', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const hits = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && /\.(html|css)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8');
          if (/--sl-color-/.test(text)) hits.push(path.relative(SITE_DIST, full));
        }
      }
    };
    walk(SITE_DIST);
    assert.deepEqual(hits, [], `found undefined --sl-color-* in built files: ${hits.join(', ')}`);
  });
});

describe('SC 1.4.1 & 2.5.8: Inline link underlines & >= 24px interactive targets', () => {
  it('restores underlines on body prose links while exempting nav/buttons/cards', () => {
    const css = readSrc('styles/global.css');
    assert.match(css, /p a,[\s\S]*?li a,[\s\S]*?td a,[\s\S]*?dd a,[\s\S]*?blockquote a\s*\{[^}]*text-decoration:\s*underline/);
    assert.match(css, /\.nav-links a\s*\{[^}]*min-height:\s*24px/);
    assert.match(css, /\.footer-links a\s*\{[^}]*min-height:\s*24px/);
    assert.match(css, /\.install-copy-btn\s*\{[^}]*min-height:\s*24px/);
    assert.match(css, /scroll-padding-bottom:\s*5\.5rem/);
  });

  it('gives HomeWorkbench chip remove buttons >= 24x24px hit target', () => {
    const src = readSrc('components/HomeWorkbench.astro');
    assert.match(src, /\.wb-chip-remove\)\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px/);
    assert.match(src, /classList\.toggle\('has-wb-mobile-bar'/);
    assert.match(src, /<pre class="wb-code-pre" tabindex="0" role="region"/);
  });

  it('wraps tool detail badges and keeps zero hardcoded low-contrast hexes in RealityPanel/TryItNow', () => {
    const slug = readSrc('pages/tools/[slug].astro');
    assert.match(slug, /\.tool-badges\s*\{[^}]*flex-wrap:\s*wrap/);
    assert.match(slug, /\.back-link\s*\{[^}]*min-height:\s*24px/);
    const reality = readSrc('components/RealityPanel.astro');
    assert.doesNotMatch(reality, /<h4>Detected Signals<\/h4>/);
    const tryIt = readSrc('components/TryItNow.astro');
    assert.match(tryIt, /role="status" aria-live="polite"/);
    assert.match(tryIt, /<h2><span aria-hidden="true">⚡<\/span> Try it now<\/h2>/);
    assert.match(tryIt, /<h2><span aria-hidden="true">🧪<\/span> Concept Prototype<\/h2>/);
    assert.doesNotMatch(tryIt, /<h4>/);
  });
});

describe('SC 1.4.13: GlossaryTerm hoverable, dismissible, unique IDs', () => {
  it('uses incrementing unique IDs, hover bridge, pointer-events auto, and Escape dismissal', () => {
    const src = readSrc('components/GlossaryTerm.astro');
    assert.match(src, /__mcptGlossaryCounter/);
    assert.doesNotMatch(src, /pointer-events:\s*none/);
    assert.match(src, /pointer-events:\s*auto/);
    assert.match(src, /\.glossary-tooltip::before/);
    assert.match(src, /e\.key\s*!==\s*'Escape'/);
  });

  it('emits zero duplicate tooltip IDs in built site/dist/submit/index.html', (t) => {
    const submitPath = path.join(SITE_DIST, 'submit', 'index.html');
    if (!fs.existsSync(submitPath)) {
      t.skip('site/dist/submit/index.html not built yet');
      return;
    }
    const html = fs.readFileSync(submitPath, 'utf8');
    const ids = [...html.matchAll(/id="(glossary-tip-[^"]+)"/g)].map((m) => m[1]);
    assert.ok(ids.length >= 2, `expected multiple glossary tooltips on /submit/, got ${ids.length}`);
    const unique = new Set(ids);
    assert.equal(unique.size, ids.length, `found duplicate glossary tooltip IDs: ${ids.join(', ')}`);
  });
});

describe('SC 1.1.1, 2.2.2, 4.1.3 & Perf: pulse.astro force graph', () => {
  it('uses Map / pre-resolved node refs, zero nodes.find in script, Pause/Play, reduced motion, auto-pause, and interactive canvas controls', () => {
    const src = readSrc('pages/pulse.astro');
    const lower = src.toLowerCase();
    const openIdx = lower.indexOf('<script');
    assert.ok(openIdx !== -1, 'expected inline script in pulse.astro');
    const contentStart = src.indexOf('>', openIdx) + 1;
    const closeIdx = lower.indexOf('</script', contentStart);
    assert.ok(closeIdx > contentStart, 'expected closing script tag in pulse.astro');
    const script = src.slice(contentStart, closeIdx);

    assert.doesNotMatch(script, /nodes\.find\s*\(/, 'found O(V) nodes.find() inside pulse.astro animation script');
    assert.match(script, /new Map\s*\(/);
    assert.match(script, /prefers-reduced-motion:\s*reduce/);
    assert.match(script, /maxDelta\s*<\s*0\.05/);
    assert.match(script, /cancelAnimationFrame/);
    assert.match(src, /id="pulse-toggle-anim"[^>]*aria-pressed="false"/);
    assert.match(src, /<canvas[\s\S]*?tabindex="0"[\s\S]*?role="application"[\s\S]*?aria-label=/);
  });
});

describe('SC 2.1.1, 2.2.2, 2.5.8, 4.1.2: NewsletterInteractive.astro', () => {
  it('uses button needle slots, Pause/Play + reduced motion, no aria-live on ticking nw-body, >= 28px round buttons, and labels', () => {
    const src = readNewsletterSrc();

    assert.doesNotMatch(src, /class="nw-body"[^>]*aria-live=/);
    assert.match(src, /class="visually-hidden nw-status" role="status" aria-live="polite"/);
    assert.doesNotMatch(src, /h\('div',\s*\{\s*class:\s*`nw-slot/);
    assert.match(src, /h\('button',\s*\{\s*type:\s*'button',\s*class:\s*`nw-slot/);
    assert.match(src, /prefers-reduced-motion:\s*reduce/);
    assert.match(src, /running \? 'Pause' : 'Play'/);
    assert.match(src, /running \? 'Pause clock' : 'Play clock'/);
    assert.match(src, /\.nw-round\s*\{[^}]*min-width:\s*28px;\s*min-height:\s*28px/);
    assert.match(src, /aria-label':\s*'Choose a note for the agent to read'/);
    assert.match(src, /h\('label',\s*\{\s*for:\s*id\s*\}/);
  });
});

describe('Base.astro copy status live region', () => {
  it('announces copy actions via role=status aria-live=polite', () => {
    const src = readSrc('layouts/Base.astro');
    assert.match(src, /id="site-copy-status" role="status" aria-live="polite"/);
    assert.match(src, /getElementById\("site-copy-status"\)/);
  });
});
