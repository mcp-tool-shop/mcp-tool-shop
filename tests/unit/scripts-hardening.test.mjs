import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { validateOverrides } from "../../scripts/validate-overrides.mjs";
import {
  normalizeMarketirPath,
  resolveMarketirOutputPath,
  validateEvidenceEntry,
} from "../../scripts/fetch-marketir.mjs";
import { parseCatalogYaml, fetchEcosystem } from "../../scripts/fetch-ecosystem.mjs";
import { resolvePartnerScreenshotPath } from "../../scripts/gen-partner-packs.mjs";
import {
  renderEvidenceLinkHtml,
  renderContactHtml,
  safeEvidenceFilename,
} from "../../scripts/gen-presskit.mjs";
import { mapWithConcurrency as syncMapWithConcurrency } from "../../scripts/sync-org-metadata.mjs";
import {
  collectToolFacts,
  parseLastPageFromLink,
  pickLatestRelease,
} from "../../scripts/fetch-github-facts.mjs";
import {
  isSafeSlug,
  isContainedIn,
  resolveScreenshotPath,
  sanitizeExternalUrl,
} from "../../scripts/lib/sanitize.mjs";

const tempDirs = [];
function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("sanitize slug and containment helpers", () => {
  it("accepts valid repo slugs", () => {
    for (const s of ["brain-dev", "LeaseGate-Lite", "my_tool.v2", "a"]) {
      assert.equal(isSafeSlug(s), true, `expected safe: ${s}`);
    }
  });

  it("rejects traversal, separators, drive letters, nulls, empty, prototype keys", () => {
    const bad = [
      "",
      ".",
      "..",
      "../escape",
      "a/../b",
      "a/b",
      "a\\b",
      "C:secret",
      "C:\\secret",
      "tool\0name",
      "foo..bar",
      "__proto__",
      "constructor",
      "prototype",
      null,
      123,
    ];
    for (const s of bad) {
      assert.equal(isSafeSlug(s), false, `expected unsafe: ${JSON.stringify(s)}`);
    }
  });

  it("checks canonical containment accurately", () => {
    const root = makeTempDir("contain-");
    assert.equal(isContainedIn(root, path.join(root, "a", "b.json")), true);
    assert.equal(isContainedIn(root, root), false);
    assert.equal(isContainedIn(root, root, { allowEqual: true }), true);
    assert.equal(isContainedIn(root, path.join(root, "..", "outside.json")), false);
    assert.equal(isContainedIn(root, `${root}-sibling/file.json`), false);
  });

  it("sanitizeExternalUrl rejects javascript:void(0), data:, vbscript:", () => {
    assert.equal(sanitizeExternalUrl("javascript:void(0)"), null);
    assert.equal(sanitizeExternalUrl("  JAVASCRIPT:alert(1)"), null);
    assert.equal(sanitizeExternalUrl("data:text/html,<h1>x</h1>"), null);
    assert.equal(sanitizeExternalUrl("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeExternalUrl("ftp://example.com/file"), null);
    assert.equal(sanitizeExternalUrl("https://example.com/docs"), "https://example.com/docs");
    assert.equal(sanitizeExternalUrl("http://example.com"), "http://example.com/");
  });
});

describe("fetch-ecosystem in-process js-yaml", () => {
  it("contains no npx or child_process subprocess execution", () => {
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../scripts/fetch-ecosystem.mjs"),
      "utf8"
    );
    assert.ok(!src.includes("execFileSync"), "must not import/use execFileSync");
    assert.ok(!src.includes("child_process"), "must not import child_process");
    assert.ok(!src.includes('"npx"'), "must not invoke npx");
    assert.ok(src.includes('from "js-yaml"'), "must import js-yaml directly");
  });

  it("parses valid catalog YAML and writes JSON in-process without temp YAML files", async () => {
    const dir = makeTempDir("eco-");
    const outPath = path.join(dir, "ecosystem.json");
    const sampleYaml = `
generated: "2026-12-29"
repos:
  - name: alpha-tool
    area: devtools
    lane: shipped
    install: "npm i alpha-tool"
`;
    const parsed = parseCatalogYaml(sampleYaml);
    assert.equal(parsed.repos.length, 1);
    assert.equal(parsed.repos[0].name, "alpha-tool");

    const written = await fetchEcosystem({
      url: "https://example.invalid/catalog.yaml",
      outPath,
      fetchImpl: async () => new Response(sampleYaml, { status: 200 }),
    });
    assert.equal(written.repos[0].name, "alpha-tool");
    const disk = JSON.parse(fs.readFileSync(outPath, "utf8"));
    assert.deepEqual(disk.repos, written.repos);
  });

  it("rejects empty repos[] and unsafe JS YAML tags", () => {
    assert.throws(() => parseCatalogYaml("generated: 2026-12-29\nrepos: []\n"), /repos\[\] is empty/);
    assert.throws(() => parseCatalogYaml("repos:\n  - fn: !!js/function 'function(){}'\n"));
  });
});

describe("validate-overrides hardening", () => {
  it("accepts valid overrides with safe keys, screenshots, and https URLs", () => {
    const pub = makeTempDir("pub-");
    const res = validateOverrides(
      {
        "valid-tool": {
          kind: "cli",
          stability: "stable",
          category: "devtools",
          screenshot: "/screenshots/valid-tool.png",
          screenshotType: "real",
          flyio: "https://example.fly.dev",
          smithery: "https://smithery.ai/servers/org/valid-tool",
        },
      },
      { publicDir: pub }
    );
    assert.equal(res.valid, true, res.errors.join("; "));
  });

  it("rejects traversal and prototype-pollution keys", () => {
    const raw = JSON.parse(
      '{"../escape":{},"a/b":{},"a\\\\b":{},"C:bad":{},"__proto__":{},"constructor":{},"prototype":{}}'
    );
    const res = validateOverrides(raw, { publicDir: makeTempDir("pub-") });
    assert.equal(res.valid, false);
    assert.equal(res.errors.length, 7);
  });

  it("rejects /screenshots/ prefix traversal and query/backslash bypasses", () => {
    const pub = makeTempDir("pub-");
    const badShots = [
      "/screenshots/../../secret.txt",
      "/screenshots/../outside.png",
      "/screenshots/sub\\evil.png",
      "/screenshots/tool.png?x=1",
      "/screenshots/tool.png#frag",
      "/screenshots/",
      "/other/tool.png",
    ];
    for (const screenshot of badShots) {
      const res = validateOverrides({ "my-tool": { screenshot } }, { publicDir: pub });
      assert.equal(res.valid, false, `expected rejection for ${screenshot}`);
    }
  });

  it("rejects javascript:void(0) and disallowed protocols in URL fields", () => {
    const pub = makeTempDir("pub-");
    const cases = [
      { flyio: "javascript:void(0)" },
      { smithery: "data:text/html,hi" },
      { url: "vbscript:msgbox(1)" },
      { docs: "file:///etc/passwd" },
    ];
    for (const entry of cases) {
      const res = validateOverrides({ "my-tool": entry }, { publicDir: pub });
      assert.equal(res.valid, false, `expected rejection for ${JSON.stringify(entry)}`);
    }
  });
});

describe("fetch-marketir path traversal and evidence URL hardening", () => {
  it("normalizes valid marketing paths", () => {
    assert.equal(
      normalizeMarketirPath("marketing/data/tools/zip-meta-map.json"),
      "data/tools/zip-meta-map.json"
    );
  });

  it("rejects traversal, absolute, drive-letter, backslash, and null-byte paths", () => {
    const outDir = makeTempDir("mkt-");
    const bad = [
      "marketing/../../package.json",
      "../site/package.json",
      "marketing/data/../../secret.json",
      "/etc/passwd",
      "marketing//etc/passwd",
      "C:/Windows/win.ini",
      "C:\\Windows\\win.ini",
      "marketing/data\\tool.json",
      "marketing/data/tool.json\0.txt",
      "marketing/",
      "",
    ];
    for (const p of bad) {
      assert.throws(() => resolveMarketirOutputPath(outDir, p), `expected throw for ${p}`);
    }
  });

  it("rejects symlink target escaping output directory", () => {
    const root = makeTempDir("mkt-sym-");
    const outDir = path.join(root, "vendor");
    const outsideDir = path.join(root, "outside");
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    const outsideFile = path.join(outsideDir, "secret.json");
    fs.writeFileSync(outsideFile, "{}");
    const linkPath = path.join(outDir, "evil.json");
    try {
      fs.symlinkSync(outsideFile, linkPath);
    } catch {
      return; // Skip if OS denies symlink creation without privilege
    }
    assert.throws(() => resolveMarketirOutputPath(outDir, "marketing/evil.json"), /symlink/);
  });

  it("validates evidence manifest URLs and local artifact filenames", () => {
    const evDir = makeTempDir("ev-");
    assert.throws(
      () => validateEvidenceEntry(evDir, { id: "bad", url: "javascript:void(0)" }),
      /disallowed protocol/
    );
    assert.throws(
      () => validateEvidenceEntry(evDir, { id: "bad-path", path: "../secret.png" }),
      /traversal/
    );
    const ok = validateEvidenceEntry(evDir, {
      id: "good",
      url: "https://example.com/proof",
      path: "evidence/proof.png",
    });
    assert.equal(ok.url, "https://example.com/proof");
    assert.ok(ok.outPath.endsWith(path.join("proof.png")));
  });
});

describe("downstream screenshot and presskit safety", () => {
  it("partner pack screenshot resolver rejects traversal", () => {
    const pub = makeTempDir("partner-pub-");
    assert.throws(
      () => resolvePartnerScreenshotPath(pub, "/screenshots/../../package.json"),
      /invalid path segment|escapes/
    );
    assert.throws(
      () => resolveScreenshotPath(pub, "/screenshots/../../../etc/passwd"),
      /invalid path segment|escapes/
    );
    const ok = resolvePartnerScreenshotPath(pub, "/screenshots/tool-a.png");
    assert.equal(ok, path.resolve(pub, "screenshots", "tool-a.png"));
  });

  it("gen-presskit never emits javascript:void(0), data:, or vbscript: hrefs", () => {
    for (const bad of ["javascript:void(0)", "data:text/html,x", "vbscript:msgbox(1)"]) {
      const evHtml = renderEvidenceLinkHtml({ id: "ev1", url: bad });
      assert.ok(!evHtml.includes("href="), `evHtml should drop unsafe href for ${bad}: ${evHtml}`);
      const contactHtml = renderContactHtml({ method: "web", value: bad, label: "Click" });
      assert.ok(!contactHtml.includes("href="), `contactHtml should drop unsafe href for ${bad}: ${contactHtml}`);
    }
    const okEv = renderEvidenceLinkHtml({ id: "ev2", url: "https://example.com/e" });
    assert.ok(okEv.includes('href="https://example.com/e"'));
    assert.equal(safeEvidenceFilename("../../secret.png"), null);
    assert.equal(safeEvidenceFilename(".."), null);
    assert.equal(safeEvidenceFilename("evidence/proof.png"), "proof.png");
  });
});

describe("sync-org-metadata bounded concurrency", () => {
  it("caps active concurrency, preserves order, and honors shouldStop", async () => {
    let active = 0;
    let maxActive = 0;
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const results = await syncMapWithConcurrency(items, 3, async (x) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return x * 2;
    });
    assert.ok(maxActive <= 3 && maxActive >= 2, `expected bounded concurrency <=3, got ${maxActive}`);
    assert.deepEqual(results, items.map((x) => x * 2));

    let started = 0;
    let stop = false;
    await syncMapWithConcurrency(items, 2, async (x) => {
      started++;
      if (x === 2) stop = true;
      await new Promise((r) => setTimeout(r, 5));
      return x;
    }, { shouldStop: () => stop });
    assert.ok(started < items.length, `expected early stop, started=${started}`);
  });
});

describe("fetch-github-facts API reduction and concurrency", () => {
  it("parses GitHub Link rel=last header and picks latest stable release", () => {
    assert.equal(
      parseLastPageFromLink('<https://api.github.com/repos/o/r/pulls?state=open&per_page=1&page=2>; rel="next", <https://api.github.com/repos/o/r/pulls?state=open&per_page=1&page=14>; rel="last"'),
      14
    );
    assert.equal(parseLastPageFromLink(null), null);

    const latest = pickLatestRelease([
      { tag_name: "v2.0.0-rc.1", prerelease: true, draft: false, published_at: "2026-12-20T00:00:00Z", html_url: "https://example.com/rc" },
      { tag_name: "v1.9.0", prerelease: false, draft: true, published_at: "2026-12-19T00:00:00Z", html_url: "https://example.com/draft" },
      { tag_name: "v1.8.0", name: "Release 1.8.0", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z", html_url: "https://example.com/18" },
    ]);
    assert.equal(latest.tag, "v1.8.0");
  });

  it("uses 4 calls unauthenticated (no search/issues, no /releases/latest, no /traffic/views)", async () => {
    const called = [];
    const fakeFetch = async (url) => {
      called.push(url);
      if (url.endsWith("/repos/org/alpha")) {
        return new Response(
          JSON.stringify({ stargazers_count: 10, forks_count: 2, subscribers_count: 3, open_issues_count: 5, pushed_at: "2026-12-01T00:00:00Z", default_branch: "main", license: { spdx_id: "MIT" }, archived: false }),
          { status: 200 }
        );
      }
      if (url.includes("/pulls?")) {
        return new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { link: '<https://api.github.com/repos/org/alpha/pulls?state=open&per_page=1&page=7>; rel="last"' },
        });
      }
      if (url.endsWith("/community/profile")) {
        return new Response(JSON.stringify({ health_percentage: 85, files: { readme: {} } }), { status: 200 });
      }
      if (url.includes("/releases?per_page=20")) {
        return new Response(
          JSON.stringify([
            { tag_name: "v1.0.0", name: "v1.0.0", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z", html_url: "https://example.com/v1" },
          ]),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected endpoint: ${url}`);
    };

    const facts = await collectToolFacts("alpha", {
      org: "org",
      token: "",
      fetchImpl: fakeFetch,
      now: Date.parse("2026-12-29T00:00:00Z"),
    });
    assert.equal(called.length, 4);
    assert.ok(!called.some((u) => u.includes("search/issues")));
    assert.ok(!called.some((u) => u.includes("releases/latest")));
    assert.ok(!called.some((u) => u.includes("traffic/views")));
    assert.equal(facts.openPRs, 7);
    assert.equal(facts.latestRelease.tag, "v1.0.0");
    assert.equal(facts.traffic, null);
    assert.equal(facts.errors.length, 0);
  });

  it("rejects traversal slug in collectToolFacts", async () => {
    await assert.rejects(
      () => collectToolFacts("../escape", { fetchImpl: async () => new Response("{}") }),
      /Invalid github-facts slug/
    );
  });

  it("includes traffic/views when authenticated (5 calls total, still no search/issues or redundant releases/latest)", async () => {
    const called = [];
    const fakeFetch = async (url) => {
      called.push(url);
      if (url.endsWith("/repos/org/alpha")) {
        return new Response(
          JSON.stringify({ stargazers_count: 1, forks_count: 0, subscribers_count: 1, open_issues_count: 0, pushed_at: "2026-12-01T00:00:00Z", default_branch: "main", license: null, archived: false }),
          { status: 200 }
        );
      }
      if (url.includes("/pulls?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/community/profile")) {
        return new Response(JSON.stringify({ health_percentage: 50, files: {} }), { status: 200 });
      }
      if (url.includes("/releases?per_page=20")) {
        return new Response(
          JSON.stringify([
            { tag_name: "v1.0.0", name: "v1.0.0", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z", html_url: "https://example.com/v1" },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith("/traffic/views")) {
        return new Response(JSON.stringify({ count: 42, uniques: 12 }), { status: 200 });
      }
      throw new Error(`Unexpected endpoint: ${url}`);
    };

    const facts = await collectToolFacts("alpha", {
      org: "org",
      token: "test-token",
      fetchImpl: fakeFetch,
      now: Date.parse("2026-12-29T00:00:00Z"),
    });
    assert.equal(called.length, 5);
    assert.ok(called.some((u) => u.endsWith("/traffic/views")));
    assert.ok(!called.some((u) => u.includes("search/issues")));
    assert.ok(!called.some((u) => u.includes("releases/latest")));
    assert.deepEqual(facts.traffic, { views14d: 42, uniques14d: 12 });
    assert.equal(facts.openPRs, 0);
  });

  it("dispatches independent endpoints concurrently (~1x latency unauthenticated and authenticated)", async () => {
    const makeSlowFetch = (state) => async (url) => {
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      await new Promise((r) => setTimeout(r, 50));
      state.active--;
      if (url.endsWith("/repos/org/alpha")) {
        return new Response(
          JSON.stringify({ stargazers_count: 5, forks_count: 1, subscribers_count: 2, open_issues_count: 3, pushed_at: "2026-12-01T00:00:00Z", default_branch: "main", license: { spdx_id: "MIT" }, archived: false }),
          { status: 200 }
        );
      }
      if (url.includes("/pulls?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/community/profile")) {
        return new Response(JSON.stringify({ health_percentage: 90, files: {} }), { status: 200 });
      }
      if (url.includes("/releases?per_page=20")) {
        return new Response(
          JSON.stringify([
            { tag_name: "v1.0.0", name: "v1.0.0", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z", html_url: "https://example.com/v1" },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith("/traffic/views")) {
        return new Response(JSON.stringify({ count: 99, uniques: 21 }), { status: 200 });
      }
      throw new Error(`Unexpected endpoint: ${url}`);
    };

    const unauthState = { active: 0, maxActive: 0 };
    const t0 = performance.now();
    const unauthFacts = await collectToolFacts("alpha", {
      org: "org",
      token: "",
      fetchImpl: makeSlowFetch(unauthState),
      now: Date.parse("2026-12-29T00:00:00Z"),
    });
    const unauthElapsed = performance.now() - t0;
    assert.equal(unauthState.maxActive, 4, `expected 4 concurrent unauth calls, got ${unauthState.maxActive}`);
    assert.ok(unauthElapsed < 150, `expected concurrent unauth < 150ms (serial ~200ms+), got ${unauthElapsed.toFixed(1)}ms`);
    assert.equal(unauthFacts.errors.length, 0);
    assert.equal(unauthFacts.stars, 5);
    assert.equal(unauthFacts.traffic, null);

    const authState = { active: 0, maxActive: 0 };
    const t1 = performance.now();
    const authFacts = await collectToolFacts("alpha", {
      org: "org",
      token: "test-token",
      fetchImpl: makeSlowFetch(authState),
      now: Date.parse("2026-12-29T00:00:00Z"),
    });
    const authElapsed = performance.now() - t1;
    assert.equal(authState.maxActive, 5, `expected 5 concurrent auth calls, got ${authState.maxActive}`);
    assert.ok(authElapsed < 150, `expected concurrent auth < 150ms (serial ~250ms+), got ${authElapsed.toFixed(1)}ms`);
    assert.equal(authFacts.errors.length, 0);
    assert.deepEqual(authFacts.traffic, { views14d: 99, uniques14d: 21 });
  });
});

describe("site-quality workflow deduplication", () => {
  it("runs kit-selftest with --skip-build --skip-invariants after test:all and build", () => {
    const yml = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../.github/workflows/site-quality.yml"),
      "utf8"
    );
    const qualitySection = yml.split("kit-pilot:")[0];
    assert.ok(
      qualitySection.includes("node scripts/kit-selftest.mjs --skip-build --skip-invariants"),
      "quality job should skip duplicate build and invariants in kit-selftest"
    );
  });
});
