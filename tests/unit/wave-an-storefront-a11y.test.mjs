import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_SRC = path.join(REPO_ROOT, 'site', 'src');

const readSrc = (rel) => fs.readFileSync(path.join(SITE_SRC, rel), 'utf8');

describe('[432c71a8] Newsletter widgets announce status updates and expose valid canvas role', () => {
  it('announces user-triggered updates in bets, dream-walk, needle, and working-set', () => {
    const bets = readSrc('scripts/newsletter/bets.ts');
    assert.match(bets, /Showing house odds without your bets\./);
    assert.match(bets, /Your odds for \$\{c\.text\}:/);
    assert.match(bets, /Updated your odds for \$\{c\.text\} to/);

    const dreamWalk = readSrc('scripts/newsletter/dream-walk.ts');
    assert.match(dreamWalk, /announceFor\(root,\s*`Moved to \$\{px\}, \$\{py\}\./);
    assert.match(dreamWalk, /announceFor\(root,\s*`Waited \$\{label\}\./);
    assert.doesNotMatch(dreamWalk, /setInterval\([\s\S]*announceFor/);

    const needle = readSrc('scripts/newsletter/needle.ts');
    assert.match(needle, /announceFor\(root,\s*`Asked \$\{n\} times at slot \$\{pos \+ 1\}:/);

    const workingSet = readSrc('scripts/newsletter/working-set.ts');
    assert.match(workingSet, /onchange:[\s\S]*announceFor\(root,\s*`\$\{label\} set to \$\{v\}\./);
  });

  it('uses role="application" instead of role="img" on the keyboard-operated dream-walk canvas', () => {
    const dreamWalk = readSrc('scripts/newsletter/dream-walk.ts');
    assert.match(dreamWalk, /h\('canvas',\s*\{[\s\S]*?tabindex:\s*0,[\s\S]*?role:\s*'application'/);
    assert.doesNotMatch(dreamWalk, /h\('canvas',\s*\{[\s\S]*?role:\s*'img'/);
  });
});

describe('[6609ab25] Target Lists why-tags wrap inside .why-cell at 200% zoom', () => {
  it('allows unbreakable tokens in .why-cell and .why-tag to wrap without overflowing into expand buttons', () => {
    const src = readSrc('pages/lab/targets.astro');
    const cellRule = src.match(/\.targets-page\s+\.why-cell\s*\{([^}]*)\}/);
    assert.ok(cellRule, 'missing .targets-page .why-cell rule');
    assert.match(cellRule[1], /min-width:\s*0/);
    assert.match(cellRule[1], /overflow-wrap:\s*anywhere/);
    assert.match(cellRule[1], /word-break:\s*break-word/);

    const tagRule = src.match(/\.targets-page\s+\.why-tag\s*\{([^}]*)\}/);
    assert.ok(tagRule, 'missing .targets-page .why-tag rule');
    assert.match(tagRule[1], /max-width:\s*100%/);
    assert.match(tagRule[1], /white-space:\s*normal/);
    assert.match(tagRule[1], /overflow-wrap:\s*anywhere/);
    assert.match(tagRule[1], /word-break:\s*break-word/);
  });
});

describe('[ab81a157] /lab/targets/ expand button preserves focus and announces fetch errors', () => {
  it('marks async load errors with role="alert" aria-live="assertive" and restores focus after re-enabling', () => {
    const src = readSrc('pages/lab/targets.astro');
    assert.match(src, /errP\.setAttribute\('role',\s*'alert'\)/);
    assert.match(src, /errP\.setAttribute\('aria-live',\s*'assertive'\)/);
    assert.match(src, /const hadFocus = document\.activeElement === btn;/);
    assert.match(src, /btn\.setAttribute\('aria-busy',\s*'true'\)/);
    assert.match(src, /btn\.removeAttribute\('aria-busy'\)/);
    assert.match(src, /if \(hadFocus && \(!document\.activeElement \|\| document\.activeElement === document\.body\)\)\s*\{\s*btn\.focus\(\);/);
  });
});

describe('[00574a2c] Primary nav indicates active page beyond color alone', () => {
  it('adds font-weight and a 2px underline on .nav-links a[aria-current="page"]', () => {
    const css = readSrc('styles/global.css');
    const activeRule = css.match(/\.nav-links\s+a\[aria-current="page"\][^{]*\{([^}]*)\}/);
    assert.ok(activeRule, 'missing .nav-links a[aria-current="page"] rule');
    assert.match(activeRule[1], /font-weight:\s*600/);
    assert.match(activeRule[1], /text-decoration:\s*underline/);
    assert.match(activeRule[1], /text-decoration-thickness:\s*2px/);
    assert.match(activeRule[1], /text-underline-offset:/);
  });
});
