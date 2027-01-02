import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { validateSubmissionsJson } from "../../scripts/validate-submissions.mjs";
import {
  genTelemetryAggregate as genRootTelemetry,
  resolveDailyRollupPath as resolveRootDailyPath,
} from "../../scripts/gen-telemetry-aggregate.mjs";
import {
  genTelemetryAggregate as genKitTelemetry,
  resolveDailyRollupPath as resolveKitDailyPath,
} from "../../packages/promo-kit/scripts/gen-telemetry-aggregate.mjs";
import {
  CLEARANCE_CSP_META,
  ingestClearance,
  sanitizeClearanceHtml,
} from "../../scripts/ingest-clearance.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SITE_SRC = path.join(REPO_ROOT, "site", "src");
const SITE_DIST = path.join(REPO_ROOT, "site", "dist");

const readSrc = (rel) => fs.readFileSync(path.join(SITE_SRC, rel), "utf8");

const tempDirs = [];
function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

describe("[26a53f07] /pulse/ Prev/Next accessible names match visible labels", () => {
  it("aligns visible text and aria-label on #pulse-prev-node and #pulse-next-node", () => {
    const src = readSrc("pages/pulse.astro");
    const prev = src.match(/<button[^>]*id="pulse-prev-node"[^>]*>([^<]+)<\/button>/);
    const next = src.match(/<button[^>]*id="pulse-next-node"[^>]*>([^<]+)<\/button>/);
    assert.ok(prev, "missing #pulse-prev-node button");
    assert.ok(next, "missing #pulse-next-node button");

    const prevLabel = prev[0].match(/aria-label="([^"]+)"/)?.[1] || "";
    const nextLabel = next[0].match(/aria-label="([^"]+)"/)?.[1] || "";
    assert.ok(
      prevLabel.toLowerCase().includes(prev[1].trim().toLowerCase()),
      `#pulse-prev-node aria-label "${prevLabel}" must contain visible "${prev[1].trim()}"`
    );
    assert.ok(
      nextLabel.toLowerCase().includes(next[1].trim().toLowerCase()),
      `#pulse-next-node aria-label "${nextLabel}" must contain visible "${next[1].trim()}"`
    );
  });
});

describe("[68f73c41] /start/ avoids nested focusable code blocks inside links", () => {
  it("places code.stack-tool-install as a sibling outside <a> in start.astro", () => {
    const src = readSrc("pages/start.astro");
    assert.doesNotMatch(src, /<a\b[^>]*class="(?:[^"]*\s)?stack-tool(?:\s[^"]*)?"[^>]*>/);
    assert.match(src, /<div class="stack-tool">\s*<a href=/);
    assert.match(src, /<\/a>\s*\{tool\.install && <code class="stack-tool-install" tabindex="0">/);
  });

  it("emits zero focusable elements nested inside <a> in built /start/", (t) => {
    const startHtml = path.join(SITE_DIST, "start", "index.html");
    if (!fs.existsSync(startHtml)) {
      t.skip("site/dist/start/index.html not built yet");
      return;
    }
    const html = fs.readFileSync(startHtml, "utf8");
    const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)];
    assert.ok(links.length > 0, "expected links in /start/");
    for (const m of links) {
      assert.doesNotMatch(m[1], /tabindex\s*=\s*["']0["']/i, `nested tabindex="0" inside link: ${m[0].slice(0, 120)}`);
      assert.doesNotMatch(m[1], /<code\b[^>]*class="[^"]*\bstack-tool-install\b/i);
    }
    const installs = html.match(/<code\b[^>]*class="[^"]*\bstack-tool-install\b[^>]*>/gi) || [];
    assert.ok(installs.length > 0, "expected keyboard-scrollable stack-tool-install elements");
    for (const tag of installs) {
      assert.match(tag, /\btabindex="0"/);
    }
  });
});

describe("[cf702ba1] /lab/targets/ .repo-link uses defined token and underline", () => {
  it("replaces undefined --color-link and keeps resting underline on a.repo-link", () => {
    const src = readSrc("pages/lab/targets.astro");
    assert.doesNotMatch(src, /var\(--color-link\)/);
    assert.match(src, /\.targets-page\s+\.repo-link\s*\{[^}]*color:\s*var\(--color-accent\)/);
    assert.match(src, /\.targets-page\s+a\.repo-link\s*\{[^}]*text-decoration:\s*underline/);
    assert.match(src, /\.targets-page\s+\.export-links\s+a\s*\{[^}]*color:\s*var\(--color-accent\)/);
    assert.match(src, /\.targets-page\s+\.export-links\s+a\s*\{[^}]*text-decoration:\s*underline/);
  });
});

describe("[76b850d1] /lab/health/ and /lab/audit/ table semantics, live status, and Fix context", () => {
  it("uses semantic tables, row headers, unique Fix labels, and live status regions", () => {
    const health = readSrc("pages/lab/health/index.astro");
    assert.match(health, /<table\b[^>]*class="queue-table"/);
    assert.match(health, /<th scope="col">Repository<\/th>/);
    assert.match(health, /<th scope="row" class="col-repo">/);
    assert.match(health, /aria-label=\{`Fix \$\{row\.repo\}`\}/);
    assert.match(health, /id="health-filter-status"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(health, /statusEl\.textContent\s*=/);

    const audit = readSrc("pages/lab/audit/index.astro");
    assert.match(audit, /<table\b[^>]*class="audit-data-table"/);
    assert.match(audit, /<th scope="col">Tool \/ Repo<\/th>/);
    assert.match(audit, /<th scope="row" class="col-name">/);
    assert.match(audit, /id="audit-filter-status"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(audit, /statusEl\.textContent\s*=/);
  });

  it("gives every Fix link in built /lab/health/ a unique accessible name", (t) => {
    const healthHtml = path.join(SITE_DIST, "lab", "health", "index.html");
    if (!fs.existsSync(healthHtml)) {
      t.skip("site/dist/lab/health/index.html not built yet");
      return;
    }
    const html = fs.readFileSync(healthHtml, "utf8");
    const fixLinks = [...html.matchAll(/<a\b[^>]*class="[^"]*\bbtn-action\b[^"]*"[^>]*>/gi)];
    assert.ok(fixLinks.length > 0, "expected Fix links on /lab/health/");
    const labels = fixLinks.map((m) => m[0].match(/aria-label="([^"]+)"/)?.[1] || "");
    assert.ok(labels.every((l) => l.startsWith("Fix ") && l.length > 4));
    assert.equal(new Set(labels).size, labels.length, "Fix link aria-labels must be unique");
    assert.match(html, /id="health-filter-status"[^>]*role="status"[^>]*aria-live="polite"/);
  });
});

describe("[87c23208] Interactive control borders >= 3.0:1 across remaining templates", () => {
  it("uses --color-border-interactive or high-contrast danger/accent borders", () => {
    assert.match(readSrc("pages/lab/targets.astro"), /\.expand-btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(readSrc("pages/lab/targets.astro"), /\.export-links a\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);

    const telemetry = readSrc("pages/lab/telemetry-export.astro");
    assert.match(telemetry, /\.btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.doesNotMatch(telemetry, /#f8514966/i);
    assert.match(telemetry, /\.btn-danger\s*\{[^}]*border-color:\s*#f85149;/);

    assert.match(readSrc("pages/lab/clearance/index.astro"), /\.report-link\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
    assert.match(readSrc("pages/lab/clearance/[slug].astro"), /\.action-link\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
    assert.match(readSrc("pages/proof/index.astro"), /\.tool-card\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);

    const proofSlug = readSrc("pages/proof/[slug].astro");
    assert.match(proofSlug, /\.btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(proofSlug, /\.claim-copy-btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(proofSlug, /\.copy-btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);

    assert.match(readSrc("pages/press/index.astro"), /\.tool-card\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);
    assert.match(readSrc("pages/press/[slug].astro"), /\.btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive\)/);

    const promo = readSrc("pages/promo/[week].astro");
    assert.match(promo, /\.copy-btn\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
    assert.match(promo, /\.verify-copy-btn\s*\{[^}]*border:\s*1px solid var\(--color-accent-fg/);
    assert.match(readSrc("pages/spotlight.astro"), /\.week-row\s*\{[^}]*border:\s*1px solid var\(--color-border-interactive/);
  });
});

describe("[92fc1d56] Queue, spotlight promo, and validateSubmissionsJson URL protocol checks", () => {
  it("sanitizes every dynamic href in lab/queue.astro and promo/[week].astro", () => {
    const queue = readSrc("pages/lab/queue.astro");
    assert.match(queue, /safeHref\(item\.goLinkUrl,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.match(queue, /safeGithubRepoUrl\(t\.fullName\)/);
    assert.match(queue, /safeHref\(item\.resourceLinks\?\.presskit,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.match(queue, /safeHref\(item\.resourceLinks\?\.outreachPack,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.doesNotMatch(queue, /<a href=\{item\.goLinkUrl\}/);
    assert.doesNotMatch(queue, /<a href=\{item\.resourceLinks\./);

    const promo = readSrc("pages/promo/[week].astro");
    assert.match(promo, /safeHref\(links\.proof,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.match(promo, /safeHref\(links\.presskit,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.match(promo, /safeHref\(links\.snippets,\s*\{\s*allowRelative:\s*true\s*\}\)/);
    assert.doesNotMatch(promo, /<a href=\{links\./);
  });

  it("rejects javascript:, data:, vbscript:, file:, and control-char URLs in validateSubmissionsJson", () => {
    const badUrls = [
      "javascript:void(0)",
      "JAVA\tSCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "not-a-url",
    ];
    for (const bad of badUrls) {
      for (const field of ["pr", "sourcePr", "url", "repo"]) {
        const res = validateSubmissionsJson({
          submissions: [{
            slug: "demo-tool",
            status: "pending",
            lane: "promo",
            submittedAt: "2026-12-29T00:00:00Z",
            [field]: bad,
          }],
        });
        assert.equal(res.valid, false, `must reject ${field}=${JSON.stringify(bad)}`);
      }
      const nestedTool = validateSubmissionsJson({
        submissions: [{
          slug: "demo-tool",
          status: "pending",
          lane: "promo",
          submittedAt: "2026-12-29T00:00:00Z",
          tool: { repo: bad },
        }],
      });
      assert.equal(nestedTool.valid, false, `must reject tool.repo=${JSON.stringify(bad)}`);
      const nestedProof = validateSubmissionsJson({
        submissions: [{
          slug: "demo-tool",
          status: "pending",
          lane: "promo",
          submittedAt: "2026-12-29T00:00:00Z",
          proof: [{ url: bad }],
        }],
      });
      assert.equal(nestedProof.valid, false, `must reject proof[0].url=${JSON.stringify(bad)}`);
    }

    const ok = validateSubmissionsJson({
      submissions: [{
        slug: "demo-tool",
        status: "pending",
        lane: "promo",
        submittedAt: "2026-12-29T00:00:00Z",
        pr: "https://github.com/mcp-tool-shop/mcp-tool-shop/pull/1",
        sourcePr: "https://github.com/mcp-tool-shop/mcp-tool-shop/pull/2",
      }],
    });
    assert.equal(ok.valid, true);
  });
});

describe("[a51e3da6] Telemetry daily rollup writer rejects path traversal in both copies", () => {
  for (const [label, resolveDaily, genTelemetry] of [
    ["scripts/gen-telemetry-aggregate.mjs", resolveRootDailyPath, genRootTelemetry],
    ["packages/promo-kit/scripts/gen-telemetry-aggregate.mjs", resolveKitDailyPath, genKitTelemetry],
  ]) {
    it(`${label} rejects traversal timestamps and non-YYYY-MM-DD keys`, () => {
      const root = makeTempDir("telemetry-traversal-");
      const eventsDir = path.join(root, "events");
      const dailyDir = path.join(root, "rollup", "daily");
      const outputPath = path.join(root, "rollup", "rollup.json");
      fs.mkdirSync(eventsDir, { recursive: true });
      fs.mkdirSync(dailyDir, { recursive: true });

      for (const badDay of ["../../evil", "..\\..\\evil", "2026-02-30", "2026-13-01", "not-a-date", "2026-01-01/.."]) {
        assert.throws(() => resolveDaily(dailyDir, badDay));
      }

      fs.writeFileSync(
        path.join(eventsDir, "evil.jsonl"),
        JSON.stringify({ type: "copy_install", timestamp: "../../evil", payload: { slug: "x" } }) + "\n"
      );
      assert.throws(() => genTelemetry({ eventsDir, outputPath, dailyDir }));
      assert.equal(fs.existsSync(path.join(root, "evil.json")), false);
      assert.equal(fs.existsSync(path.join(root, "rollup", "evil.json")), false);

      // Valid date still writes inside dailyDir
      fs.writeFileSync(
        path.join(eventsDir, "evil.jsonl"),
        JSON.stringify({ type: "copy_install", timestamp: "2026-12-29T12:00:00Z", payload: { slug: "x" } }) + "\n"
      );
      const res = genTelemetry({ eventsDir, outputPath, dailyDir });
      assert.equal(res.dailyCount, 1);
      assert.equal(fs.existsSync(path.join(dailyDir, "2026-12-29.json")), true);
    });
  }
});

describe("[71cc7f72] Clearance HTML sanitization and CSP blocking", () => {
  it("strips scripts, handlers, active embeds, meta refresh, and unsafe URLs and injects strict CSP", () => {
    const evil = [
      "<!doctype html><html><head>",
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<meta http-equiv="Content-Security-Policy" content="default-src *">',
      '<base href="https://evil.example/">',
      "<title>Demo</title></head><body>",
      "<script>alert(1)</script>",
      "<scr<script>ipt>alert(2)</script>",
      '<img src="x" onerror="alert(3)">',
      '<a href="javascript:void(0)">bad1</a>',
      '<a href="java\tscript:alert(4)">bad2</a>',
      '<a href="&#106;avascript:alert(5)">bad3</a>',
      '<iframe src="https://evil.example"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<div srcdoc="<script>alert(6)</script>" onclick=alert(7)>ok</div>',
      '<a href="https://example.com/safe">safe</a>',
      "</body></html>",
    ].join("\n");

    const clean = sanitizeClearanceHtml(evil);
    assert.ok(clean.includes(CLEARANCE_CSP_META));
    assert.doesNotMatch(clean, /<script\b/i);
    assert.doesNotMatch(clean, /<iframe\b/i);
    assert.doesNotMatch(clean, /<object\b/i);
    assert.doesNotMatch(clean, /<embed\b/i);
    assert.doesNotMatch(clean, /<base\b/i);
    assert.doesNotMatch(clean, /http-equiv\s*=\s*"refresh"/i);
    assert.doesNotMatch(clean, /default-src\s+\*/i);
    assert.doesNotMatch(clean, /\bonerror\s*=/i);
    assert.doesNotMatch(clean, /\bonclick\s*=/i);
    assert.doesNotMatch(clean, /\bsrcdoc\s*=/i);
    assert.doesNotMatch(clean, /javascript:/i);
    assert.doesNotMatch(clean, /&#106;avascript:/i);
    assert.match(clean, /href="https:\/\/example\.com\/safe"/);
  });

  it("ingestClearance sanitizes report.html before writing to dest and iframe removes allow-same-origin", () => {
    const sourceDir = makeTempDir("clr-src-");
    const destDir = makeTempDir("clr-dest-");
    const slugDir = path.join(sourceDir, "demo");
    fs.mkdirSync(slugDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceDir, "runs.json"),
      JSON.stringify([{ name: "demo", slug: "demo", tier: "GREEN", score: 90, date: "2026-12-29" }])
    );
    fs.writeFileSync(
      path.join(slugDir, "report.html"),
      '<html><head><title>R</title></head><body><script>alert(1)</script><p onerror="x()">hello</p></body></html>'
    );
    ingestClearance(sourceDir, destDir);
    const out = fs.readFileSync(path.join(destDir, "demo", "report.html"), "utf8");
    assert.ok(out.includes(CLEARANCE_CSP_META));
    assert.doesNotMatch(out, /<script/i);
    assert.doesNotMatch(out, /onerror/i);
    assert.match(out, /<p>hello<\/p>/);

    const slugPage = readSrc("pages/lab/clearance/[slug].astro");
    assert.match(slugPage, /sandbox=""/);
    assert.doesNotMatch(slugPage, /sandbox="allow-same-origin"/);
  });

  it("[31e239ee] strips deeply nested (>10 passes) blocked attributes and tags to fixpoint", () => {
    const depth = 15;
    let nestedBase = "<base>";
    for (let i = 0; i < depth; i++) nestedBase = `<ba${nestedBase}se>`;
    let nestedEmbed = "<embed>";
    for (let i = 0; i < depth; i++) nestedEmbed = `<emb${nestedEmbed}ed>`;

    const nestedAttr = `<div on${nestedBase}click="alert(1)">ok</div>`;
    const nestedEmbedAttr = `<img on${nestedEmbed}error="alert(2)">`;
    const nestedTag = `<scr${nestedBase}ipt>alert(3)</script>`;
    const nestedHref = `<a h${nestedBase}ref="javascript:alert(4)">x</a>`;

    const clean = sanitizeClearanceHtml(`<html><head></head><body>${nestedAttr}${nestedEmbedAttr}${nestedHref}${nestedTag}</body></html>`);
    assert.ok(clean.includes(CLEARANCE_CSP_META));
    assert.doesNotMatch(clean, /\bonclick\s*=/i);
    assert.doesNotMatch(clean, /\bonerror\s*=/i);
    assert.doesNotMatch(clean, /<script\b/i);
    assert.doesNotMatch(clean, /alert\(3\)/i);
    assert.doesNotMatch(clean, /javascript:/i);
    assert.match(clean, /<div>ok<\/div>/);
    assert.match(clean, /<img>/);
    assert.match(clean, /<a>x<\/a>/);
  });

  it("[31e239ee] never injects CSP meta inside RCDATA/RAWTEXT elements, attributes, or body", () => {
    // <head> spoofed inside <title> RCDATA
    const titleSpoof = sanitizeClearanceHtml("<title><head></title><body><p>ok</p></body>");
    assert.ok(titleSpoof.startsWith(`<head>${CLEARANCE_CSP_META}</head>\n`));
    assert.ok(titleSpoof.includes("<title><head></title>"), "CSP must not be injected inside <title>");

    // <head> spoofed inside <title> after <html> and before a second <head>
    const htmlTitleSpoof = sanitizeClearanceHtml("<!doctype html><html><title><head></title><head></head><body><p>ok</p></body></html>");
    const cspIdx = htmlTitleSpoof.indexOf(CLEARANCE_CSP_META);
    const titleIdx = htmlTitleSpoof.indexOf("<title>");
    assert.ok(cspIdx !== -1 && cspIdx < titleIdx, "CSP must be injected before <title>, not inside it");
    assert.ok(htmlTitleSpoof.includes("<title><head></title>"));

    // <head> spoofed inside <textarea>, <style>, attribute value, or after <body>
    for (const raw of [
      "<textarea><head></textarea><p>ok</p>",
      "<style>/* <head> */</style><p>ok</p>",
      '<div data-x="<head>">ok</div>',
      "<html><body><head></head><p>ok</p></body></html>",
    ]) {
      const out = sanitizeClearanceHtml(raw);
      const pos = out.indexOf(CLEARANCE_CSP_META);
      assert.ok(pos !== -1, `CSP missing for ${raw}`);
      assert.ok(pos < out.indexOf("<p>ok</p>") || pos < out.indexOf("<div"), `CSP must precede content for ${raw}`);
      assert.doesNotMatch(out, /<title>[\s\S]*Content-Security-Policy[\s\S]*<\/title>/i);
      assert.doesNotMatch(out, /<textarea>[\s\S]*Content-Security-Policy[\s\S]*<\/textarea>/i);
      assert.doesNotMatch(out, /<style>[\s\S]*Content-Security-Policy[\s\S]*<\/style>/i);
      assert.doesNotMatch(out, /<body\b[^>]*>[\s\S]*Content-Security-Policy/i);
    }
  });
});
