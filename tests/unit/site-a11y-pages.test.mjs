import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_SRC = path.join(REPO_ROOT, 'site', 'src');
const SITE_DIST = path.join(REPO_ROOT, 'site', 'dist');

const EXCLUDED_PAGES = new Set([
  'pulse.astro',
  'index.astro',
  'review.astro',
  'tools/index.astro',
  'tools/[slug].astro',
]);

const OWNED_COMPONENTS = [
  'components/ProofBadge.astro',
  'components/RealityPills.astro',
  'components/ReceiptLink.astro',
  'components/marketir/PublicProof.astro',
];

function walkFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, ext, out);
    else if (entry.isFile() && entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

function getOwnedAstroFiles() {
  const pagesDir = path.join(SITE_SRC, 'pages');
  const pages = walkFiles(pagesDir, '.astro')
    .filter((f) => !EXCLUDED_PAGES.has(path.relative(pagesDir, f).replace(/\\/g, '/')));
  const comps = OWNED_COMPONENTS
    .map((rel) => path.join(SITE_SRC, rel))
    .filter((f) => fs.existsSync(f));
  return [...pages, ...comps];
}

function stripDelimitedRanges(input, openMarker, closeMarker) {
  const lower = input.toLowerCase();
  const openLow = openMarker.toLowerCase();
  const closeLow = closeMarker.toLowerCase();
  let out = '';
  let cursor = 0;
  while (cursor < input.length) {
    const start = lower.indexOf(openLow, cursor);
    if (start === -1) {
      out += input.slice(cursor);
      break;
    }
    out += input.slice(cursor, start);
    const closeIdx = lower.indexOf(closeLow, start + openLow.length);
    if (closeIdx === -1) break;
    const endTagClose = closeMarker.endsWith('>') ? closeIdx + closeLow.length : lower.indexOf('>', closeIdx + closeLow.length) + 1;
    cursor = endTagClose > 0 ? endTagClose : input.length;
  }
  return out;
}

function stripNonContentHtml(html) {
  let out = stripDelimitedRanges(html, '<script', '</script');
  out = stripDelimitedRanges(out, '<style', '</style');
  out = stripDelimitedRanges(out, '<!--', '-->');
  return out;
}

function stripAstroFrontmatterAndCode(src) {
  let body = src;
  if (body.startsWith('---')) {
    const end = body.indexOf('---', 3);
    if (end !== -1) body = body.slice(end + 3);
  }
  return stripNonContentHtml(body);
}

function isOwnedDistHtml(relPosix) {
  if (
    relPosix === 'index.html' ||
    relPosix === 'pulse/index.html' ||
    relPosix === 'review/index.html' ||
    relPosix.startsWith('tools/')
  ) {
    return false;
  }
  // Ignore embedded raw third-party clearance report HTML snapshots under public/lab/clearance/*/report.html
  if (relPosix.startsWith('lab/clearance/') && relPosix.endsWith('/report.html')) {
    return false;
  }
  // Ignore raw non-Astro public artifacts if any
  return true;
}

function findUnlabeledFormControls(markup) {
  const labelFor = new Set();
  for (const m of markup.matchAll(/<label\b[^>]*\bfor\s*=\s*["']([^"']+)["']/gi)) {
    labelFor.add(m[1]);
  }
  const unlabeled = [];
  for (const m of markup.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    if (tag === 'input' && /\btype\s*=\s*["']?(hidden|submit|button|reset)["']?/i.test(attrs)) continue;
    const hasAriaLabel = /\baria-label\s*=\s*["'][^"']+["']/i.test(attrs);
    const hasAriaLabelledBy = /\baria-labelledby\s*=\s*["'][^"']+["']/i.test(attrs);
    const idMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i);
    const hasLabelFor = idMatch ? labelFor.has(idMatch[1]) : false;
    if (!hasAriaLabel && !hasAriaLabelledBy && !hasLabelFor) {
      unlabeled.push(`<${tag}${attrs}>`);
    }
  }
  return unlabeled;
}

function findRolelessAriaLabels(markup) {
  const hits = [];
  for (const m of markup.matchAll(/<(span|div)\b([^>]*\baria-label\s*=[^>]*)>/gi)) {
    const attrs = m[2];
    if (!/\brole\s*=\s*["'][^"']+["']/i.test(attrs)) {
      hits.push(m[0]);
    }
  }
  return hits;
}

describe('owned Astro source accessibility checks', () => {
  const files = getOwnedAstroFiles();

  it('has zero nested <main> landmarks in owned pages/components', () => {
    const offenders = [];
    for (const file of files) {
      const body = stripAstroFrontmatterAndCode(fs.readFileSync(file, 'utf8'));
      if (/<main[\s>]/i.test(body)) {
        offenders.push(path.relative(REPO_ROOT, file).replace(/\\/g, '/'));
      }
    }
    assert.deepEqual(offenders, [], `found nested <main> in: ${offenders.join(', ')}`);
  });

  it('gives every <table> a <caption> and every <th> a scope attribute', () => {
    const missingCaption = [];
    const missingScope = [];
    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const body = stripAstroFrontmatterAndCode(fs.readFileSync(file, 'utf8'));
      const tables = [...body.matchAll(/<table\b[\s\S]*?<\/table>/gi)];
      tables.forEach((m, idx) => {
        if (!/<caption[\s>]/i.test(m[0])) {
          missingCaption.push(`${rel}#table-${idx + 1}`);
        }
      });
      for (const th of body.matchAll(/<th(?:\s[^>]*)?>/gi)) {
        if (!/\bscope\s*=\s*["'](col|row|colgroup|rowgroup)["']/i.test(th[0])) {
          missingScope.push(`${rel}: ${th[0]}`);
        }
      }
    }
    assert.deepEqual(missingCaption, [], `tables missing <caption>: ${missingCaption.join(', ')}`);
    assert.deepEqual(missingScope, [], `<th> missing scope: ${missingScope.join(', ')}`);
  });

  it('has zero heading-level skips in owned Astro templates', () => {
    const skips = [];
    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const body = stripAstroFrontmatterAndCode(fs.readFileSync(file, 'utf8'));
      const levels = [...body.matchAll(/<h([1-6])(?:\s|>)/gi)].map((m) => Number(m[1]));
      for (let i = 1; i < levels.length; i++) {
        if (levels[i] > levels[i - 1] + 1) {
          skips.push(`${rel}: h${levels[i - 1]} -> h${levels[i]}`);
        }
      }
    }
    assert.deepEqual(skips, [], `heading skips found: ${skips.join(', ')}`);
  });

  it('labels all form controls and adds type="button" + aria-pressed on filter chips in lab/audit and lab/health', () => {
    for (const rel of ['site/src/pages/lab/audit/index.astro', 'site/src/pages/lab/health/index.astro']) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      const body = stripAstroFrontmatterAndCode(src);
      const unlabeled = findUnlabeledFormControls(body);
      assert.deepEqual(unlabeled, [], `${rel} has unlabeled form controls: ${unlabeled.join(', ')}`);

      const chips = [...body.matchAll(/<button\b([^>]*\bclass="[^"]*\bchip\b[^"]*"[^>]*)>/gi)];
      assert.ok(chips.length > 0, `${rel} should have filter chips`);
      for (const chip of chips) {
        assert.match(chip[1], /\btype="button"/, `${rel} chip missing type="button": ${chip[0]}`);
        assert.match(chip[1], /\baria-pressed="(true|false)"/, `${rel} chip missing aria-pressed: ${chip[0]}`);
      }
    }
  });

  it('has zero role-less <span/div aria-label="..."> in owned Astro files', () => {
    const offenders = [];
    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const body = stripAstroFrontmatterAndCode(fs.readFileSync(file, 'utf8'));
      for (const hit of findRolelessAriaLabels(body)) {
        offenders.push(`${rel}: ${hit}`);
      }
    }
    assert.deepEqual(offenders, [], `role-less aria-label elements found: ${offenders.join(', ')}`);
  });

  it('adds tabindex="0" to <pre> blocks in owned Astro pages', () => {
    const offenders = [];
    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
      const body = stripAstroFrontmatterAndCode(fs.readFileSync(file, 'utf8'));
      for (const pre of body.matchAll(/<pre\b([^>]*)>/gi)) {
        if (!/\btabindex\s*=\s*["']0["']/i.test(pre[1])) {
          offenders.push(`${rel}: ${pre[0]}`);
        }
      }
    }
    assert.deepEqual(offenders, [], `<pre> blocks missing tabindex="0": ${offenders.join(', ')}`);
  });
});

describe('built site/dist accessibility checks', () => {
  it('has zero pages with more than one <main> element', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const offenders = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (rel.startsWith('lab/clearance/') && rel.endsWith('/report.html')) continue;
      const html = stripNonContentHtml(fs.readFileSync(file, 'utf8'));
      const count = (html.match(/<main[\s>]/gi) || []).length;
      if (count > 1) offenders.push(`${rel} (${count})`);
    }
    assert.deepEqual(offenders, [], `pages with multiple <main> landmarks: ${offenders.join(', ')}`);
  });

  it('gives every <table> across all built pages a <caption> and scoped <th> headers', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const missingCaption = [];
    const missingScope = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (rel.startsWith('lab/clearance/') && rel.endsWith('/report.html')) continue;
      const html = stripNonContentHtml(fs.readFileSync(file, 'utf8'));
      const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)];
      tables.forEach((m, idx) => {
        if (!/<caption[\s>]/i.test(m[0])) {
          missingCaption.push(`${rel}#table-${idx + 1}`);
        }
        for (const th of m[0].matchAll(/<th(?:\s[^>]*)?>/gi)) {
          if (!/\bscope\s*=\s*["'](col|row|colgroup|rowgroup)["']/i.test(th[0])) {
            missingScope.push(`${rel}#table-${idx + 1}: ${th[0]}`);
          }
        }
      });
    }
    assert.deepEqual(missingCaption, [], `built tables missing <caption>: ${missingCaption.join(', ')}`);
    assert.deepEqual(missingScope, [], `built <th> missing scope: ${missingScope.join(', ')}`);
  });

  it('has zero heading-level skips across owned built pages', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const skips = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (!isOwnedDistHtml(rel)) continue;
      const html = stripNonContentHtml(fs.readFileSync(file, 'utf8'));
      const levels = [...html.matchAll(/<h([1-6])(?:\s|>)/gi)].map((m) => Number(m[1]));
      for (let i = 1; i < levels.length; i++) {
        if (levels[i] > levels[i - 1] + 1) {
          skips.push(`${rel}: h${levels[i - 1]} -> h${levels[i]}`);
        }
      }
    }
    assert.deepEqual(skips, [], `built heading skips found: ${skips.join(', ')}`);
  });

  it('labels all form controls in built /lab/audit/ and /lab/health/', (t) => {
    const auditHtml = path.join(SITE_DIST, 'lab', 'audit', 'index.html');
    const healthHtml = path.join(SITE_DIST, 'lab', 'health', 'index.html');
    if (!fs.existsSync(auditHtml) || !fs.existsSync(healthHtml)) {
      t.skip('site/dist/lab/{audit,health}/index.html not built yet');
      return;
    }
    for (const file of [auditHtml, healthHtml]) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      const html = stripNonContentHtml(fs.readFileSync(file, 'utf8'));
      const unlabeled = findUnlabeledFormControls(html);
      assert.deepEqual(unlabeled, [], `${rel} has unlabeled form controls: ${unlabeled.join(', ')}`);
    }
  });

  it('has zero role-less <span/div aria-label="..."> across owned built pages', (t) => {
    if (!fs.existsSync(SITE_DIST)) {
      t.skip('site/dist not built yet');
      return;
    }
    const offenders = [];
    for (const file of walkFiles(SITE_DIST, '.html')) {
      const rel = path.relative(SITE_DIST, file).replace(/\\/g, '/');
      if (!isOwnedDistHtml(rel)) continue;
      const html = stripNonContentHtml(fs.readFileSync(file, 'utf8'));
      for (const hit of findRolelessAriaLabels(html)) {
        offenders.push(`${rel}: ${hit}`);
      }
    }
    assert.deepEqual(offenders, [], `built role-less aria-label elements found: ${offenders.join(', ')}`);
  });
});
