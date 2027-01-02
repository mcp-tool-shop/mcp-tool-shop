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

function parseRootTokens(css) {
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, 'expected :root block in global.css');
  const tokens = new Map();
  for (const m of rootMatch[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    tokens.set(m[1].trim(), m[2].trim());
  }
  return tokens;
}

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

describe('[1fb54e39] Homepage stack toggle buttons include per-tool accessible names', () => {
  it('sets per-tool aria-label and data-stack-name at both render sites in HomeWorkbench.astro and syncs on toggle', () => {
    const src = readSrc('components/HomeWorkbench.astro');

    // Site 1: SSR default path tool card
    assert.match(
      src,
      /data-stack-toggle=\{tool\.repo\}[\s\S]*?data-stack-name=\{tool\.name\}[\s\S]*?aria-label=\{inStack \? `In stack: \$\{tool\.name\}` : `Add to stack: \$\{tool\.name\}`\}/,
    );

    // Site 2: Client-side renderToolCard
    assert.match(
      src,
      /toggleBtn\.setAttribute\('data-stack-toggle',\s*tool\.repo\);\s*toggleBtn\.setAttribute\('data-stack-name',\s*tool\.name\);\s*toggleBtn\.setAttribute\('aria-pressed',\s*inStack \? 'true' : 'false'\);\s*toggleBtn\.setAttribute\('aria-label',\s*inStack \? `In stack: \$\{tool\.name\}` : `Add to stack: \$\{tool\.name\}`\);/,
    );

    // Dynamic sync helpers keep aria-label aligned with stack state
    assert.match(
      src,
      /function syncButtonsIn[\s\S]*?const name = btn\.getAttribute\('data-stack-name'\) \|\| toolsByRepo\[repo\]\?\.name \|\| repo;[\s\S]*?btn\.setAttribute\('aria-label',\s*added \? `In stack: \$\{name\}` : `Add to stack: \$\{name\}`\);/,
    );
    assert.match(
      src,
      /function syncChangedStackButtons[\s\S]*?const name = btn\.getAttribute\('data-stack-name'\) \|\| toolsByRepo\[repo\]\?\.name \|\| repo;[\s\S]*?btn\.setAttribute\('aria-label',\s*added \? `In stack: \$\{name\}` : `Add to stack: \$\{name\}`\);/,
    );
  });

  it('sets per-tool aria-label and data-stack-name at both SSR render sites in pages/index.astro', () => {
    const src = readSrc('pages/index.astro');

    // Site 3: Featured tools section
    assert.match(
      src,
      /data-stack-toggle=\{project\.repo\}[\s\S]*?data-stack-name=\{project\.name\}[\s\S]*?aria-label=\{inInitial \? `In stack: \$\{project\.name\}` : `Add to stack: \$\{project\.name\}`\}/,
    );

    // Site 4: What we build default area panel
    assert.match(
      src,
      /data-stack-toggle=\{p\.repo\}[\s\S]*?data-stack-name=\{p\.name\}[\s\S]*?aria-label=\{added \? `In stack: \$\{p\.name\}` : `Add to stack: \$\{p\.name\}`\}/,
    );
  });

  it('sets per-tool aria-label and data-stack-name in scripts/home-interactive.ts area panel builder', () => {
    const src = readSrc('scripts/home-interactive.ts');

    // Site 5: Lazy-rendered studio area panel
    assert.match(
      src,
      /toggle\.setAttribute\('data-stack-toggle',\s*repo\);\s*toggle\.setAttribute\('data-stack-name',\s*name\);\s*toggle\.setAttribute\('aria-pressed',\s*'false'\);\s*toggle\.setAttribute\('aria-label',\s*`Add to stack: \$\{name\}`\);/,
    );
  });

  it('gives every rendered stack toggle button in dist/index.html a per-tool aria-label when built', () => {
    const indexHtmlPath = path.join(SITE_DIST, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) return;
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    const buttons = [...html.matchAll(/<button\b[^>]*data-stack-toggle="([^"]+)"[^>]*>/g)];
    assert.ok(buttons.length > 0, 'expected stack toggle buttons in built dist/index.html');
    for (const m of buttons) {
      const labelMatch = m[0].match(/aria-label="([^"]+)"/);
      assert.ok(labelMatch, `stack toggle button for ${m[1]} missing aria-label`);
      assert.match(labelMatch[1], /^(Add to stack|In stack): .+/, `unexpected aria-label for ${m[1]}: ${labelMatch[1]}`);
    }
  });
});

describe('[42d599fd] Danger badges, telemetry export danger button, and gated newsletter notes meet 4.5:1 contrast', () => {
  it('uses --color-danger-fg on ProofBadge frozen variant instead of hardcoded #f85149', () => {
    const src = readSrc('components/ProofBadge.astro');
    const frozenRule = src.match(/\.proof-badge-frozen\s*\{([^}]*)\}/);
    assert.ok(frozenRule, 'missing .proof-badge-frozen rule');
    assert.match(frozenRule[1], /color:\s*var\(--color-danger-fg/);
    assert.doesNotMatch(frozenRule[1], /color:\s*#f85149/i);
  });

  it('uses --color-danger-fg on telemetry-export .btn-danger and :hover while preserving danger border', () => {
    const src = readSrc('pages/lab/telemetry-export.astro');
    const baseRule = src.match(/\.btn-danger\s*\{([^}]*)\}/);
    assert.ok(baseRule, 'missing .btn-danger rule');
    assert.match(baseRule[1], /color:\s*var\(--color-danger-fg/);
    assert.doesNotMatch(baseRule[1], /(?<![-\w])color:\s*#f85149/i);
    assert.match(baseRule[1], /border-color:\s*#f85149;/);

    const hoverRule = src.match(/\.btn-danger:hover\s*\{([^}]*)\}/);
    assert.ok(hoverRule, 'missing .btn-danger:hover rule');
    assert.match(hoverRule[1], /color:\s*var\(--color-danger-fg/);
    assert.match(hoverRule[1], /background:\s*var\(--color-danger-subtle/);
  });

  it('removes 0.45 opacity from .nw-note.gated and uses accessible foreground color token', () => {
    const src = readSrc('components/NewsletterInteractive.astro');
    const gatedRule = src.match(/\.nw-note\.gated\s*\{([^}]*)\}/);
    assert.ok(gatedRule, 'missing .nw-note.gated rule');
    assert.doesNotMatch(gatedRule[1], /opacity\s*:/i);
    assert.match(gatedRule[1], /color:\s*var\(--color-fg-subtle\)/);
    assert.match(gatedRule[1], /text-decoration:\s*line-through/);
  });

  it('verifies >= 4.5:1 WCAG contrast for danger-fg on danger-subtle and fg-subtle on canvas-default', () => {
    const tokens = parseRootTokens(readSrc('styles/global.css'));
    const dangerFg = parseColor(resolveToken(tokens, '--color-danger-fg'));
    const dangerTint = parseColor(resolveToken(tokens, '--color-danger-subtle'));
    const fgSubtle = parseColor(resolveToken(tokens, '--color-fg-subtle'));
    const canvasDefault = parseColor(resolveToken(tokens, '--color-canvas-default'));

    for (const surfaceName of ['--color-canvas-default', '--color-canvas-subtle', '--color-canvas-overlay']) {
      const surface = parseColor(resolveToken(tokens, surfaceName));
      const bg = compositeOver(dangerTint, surface);
      const ratio = contrastRatio(dangerFg, bg);
      assert.ok(ratio >= 4.5, `expected --color-danger-fg on danger-subtle/${surfaceName} >= 4.5:1, got ${ratio.toFixed(2)}:1`);
    }

    const gatedRatio = contrastRatio(fgSubtle, canvasDefault);
    assert.ok(gatedRatio >= 4.5, `expected --color-fg-subtle on --color-canvas-default >= 4.5:1, got ${gatedRatio.toFixed(2)}:1`);
  });
});
