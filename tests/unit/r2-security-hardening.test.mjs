import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generateScorecards } from "../../scripts/gen-worthy-scorecard.mjs";
import { detectGaps, generateFixitPrs } from "../../scripts/gen-fixit-prs.mjs";
import { generateCampaignBundle } from "../../scripts/gen-promo.mjs";
import { validatePatch } from "../../scripts/apply-control-patch.mjs";
import { validatePatch as validatePromoKitPatch } from "../../packages/promo-kit/scripts/apply-control-patch.mjs";
import {
  resolveCampaignRefPath,
  resolveToolRefPath,
  resolveAudienceRefPath,
  resolveCampaignOutDir,
} from "../../scripts/gen-campaign-bundles.mjs";
import {
  resolveCampaignRefPath as resolveLinksCampaignRefPath,
  validateMessageChannel,
} from "../../scripts/gen-links.mjs";
import { resolveGoLinkOutDir } from "../../scripts/gen-go-links.mjs";
import {
  resolveTargetOutDir,
  resolveTargetDraftPath,
  resolveTargetToolPath,
} from "../../scripts/gen-targets.mjs";
import { resolveBatchResultsPath, buildOpsRecord } from "../../scripts/ingest-ops.mjs";
import { buildOutreachRun, writeSpotlightKit } from "../../scripts/gen-outreach-run.mjs";
import { generatePartnerTargets } from "../../scripts/gen-partner-targets.mjs";
import { validateUrl, sanitizeExternalUrl } from "../../scripts/lib/sanitize.mjs";
import { validateSubmission } from "../../scripts/validate-submissions.mjs";
import { safeHttpUrl, safeHref, safeEvidencePath } from "../../site/src/lib/safe-url.mjs";
import { getToolBySlug, clearMarketIrCache } from "../../site/src/lib/marketir/loader.mjs";

const TRAVERSAL_SLUGS = [
  "../escape",
  "../../outside",
  "a/b",
  "a\\b",
  "C:\\Windows\\System32",
  "C:evil",
  "foo\0bar",
  "..",
  ".",
  "",
  "foo..bar",
  "__proto__",
];

const UNSAFE_URLS = [
  "javascript:void(0)",
  "JAVASCRIPT:alert(1)",
  "java\tscript:alert(1)",
  "java\nscript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "ftp://example.com/file",
  "https\t://evil.com",
  "//evil.com/path",
  "/\\evil.com/path",
];

const tempDirs = [];
function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("[2d5a4c30] worthy.json slug traversal protection", () => {
  it("generateScorecards rejects traversal slugs before mkdir/write", () => {
    const root = makeTempDir("r2-scorecard-");
    const outDir = path.join(root, "out");
    for (const bad of TRAVERSAL_SLUGS) {
      if (bad === "__proto__") continue; // handled via JSON.parse below
      const worthyPath = path.join(root, "worthy.json");
      fs.writeFileSync(
        worthyPath,
        JSON.stringify({
          rubric: { criteria: ["c1"], minimumScore: 1 },
          repos: { [bad]: { worthy: false, score: 0, reason: "x", missing: ["c1"] } },
        }),
      );
      assert.throws(() => generateScorecards(worthyPath, outDir), /Invalid worthy\.json repo slug/);
      assert.equal(fs.existsSync(outDir), false, `must not create outDir for ${JSON.stringify(bad)}`);
    }
    const protoWorthy = path.join(root, "worthy-proto.json");
    fs.writeFileSync(
      protoWorthy,
      '{"rubric":{"criteria":["c1"],"minimumScore":1},"repos":{"__proto__":{"worthy":false,"score":0,"reason":"x","missing":["c1"]}}}',
    );
    assert.throws(() => generateScorecards(protoWorthy, outDir), /Invalid worthy\.json repo slug/);
  });

  it("detectGaps and generateFixitPrs reject traversal slugs", () => {
    const root = makeTempDir("r2-fixit-");
    const dataDir = path.join(root, "data");
    const outDir = path.join(root, "out");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "automation.ignore.json"), "[]");

    for (const bad of TRAVERSAL_SLUGS) {
      const worthy = JSON.parse(
        `{"rubric":{"criteria":["No known security issues"],"minimumScore":1},"repos":{${JSON.stringify(bad)}:{"worthy":false,"score":0,"reason":"x","missing":["No known security issues"]}}}`,
      );
      assert.throws(() => detectGaps(worthy), /Invalid worthy\.json repo slug/);
      fs.writeFileSync(path.join(dataDir, "worthy.json"), JSON.stringify(worthy));
      if (bad === "__proto__") {
        fs.writeFileSync(
          path.join(dataDir, "worthy.json"),
          '{"rubric":{"criteria":["No known security issues"],"minimumScore":1},"repos":{"__proto__":{"worthy":false,"score":0,"reason":"x","missing":["No known security issues"]}}}',
        );
      }
      assert.throws(() => generateFixitPrs({ dataDir, outDir }), /Invalid worthy\.json repo slug/);
    }
    assert.equal(fs.existsSync(path.join(root, "escape")), false);
  });
});

describe("[712b5d4f] campaign ID traversal and promo-queue patch validation", () => {
  it("generateCampaignBundle rejects traversal campaign IDs and slugs", () => {
    const root = makeTempDir("r2-promo-");
    const bundlesBase = path.join(root, "promo-bundles");
    for (const badId of TRAVERSAL_SLUGS) {
      if (!badId) continue; // empty id skips generation intentionally
      assert.throws(
        () =>
          generateCampaignBundle(
            {
              week: "2026-12-29",
              promotionType: "own",
              slugs: ["valid-tool"],
              campaign: { id: badId, goal: "test" },
            },
            [],
            { bundlesBase },
          ),
        /Invalid campaign\.id/,
      );
    }
    assert.throws(
      () =>
        generateCampaignBundle(
          {
            week: "2026-12-29",
            promotionType: "own",
            slugs: ["../escape"],
            campaign: { id: "valid-campaign", goal: "test" },
          },
          [],
          { bundlesBase },
        ),
      /Invalid promo-queue slug/,
    );
    assert.equal(fs.existsSync(path.join(root, "escape")), false);
  });

  it("apply-control-patch and promo-kit validate promo-queue.json strictly", () => {
    for (const fn of [validatePatch, validatePromoKitPatch]) {
      assert.equal(
        fn({
          "promo-queue.json": {
            week: "2026-12-29",
            promotionType: "own",
            slugs: [{ slug: "zip-meta-map", channels: ["presskit"], reason: "launch" }],
            campaign: {
              id: "zmm-launch-2026-12",
              goal: "launch",
              period: { start: "2026-12-29", end: "2027-01-05" },
            },
            notes: "ok",
          },
        }).valid,
        true,
      );
      assert.equal(
        fn({ "promo-queue.json": { campaign: { id: "../escape" } } }).valid,
        false,
      );
      assert.equal(
        fn({ "promo-queue.json": { slugs: ["../escape"] } }).valid,
        false,
      );
      assert.equal(
        fn({ "promo-queue.json": { slugs: [{ slug: "ok", channels: ["evil"] }] } }).valid,
        false,
      );
      assert.equal(
        fn({ "promo-queue.json": { arbitraryField: "boom" } }).valid,
        false,
      );
      assert.equal(
        fn({ "promo-queue.json": { promotionType: "untrusted" } }).valid,
        false,
      );
      assert.equal(
        fn({ "promo-queue.json": { week: "../../evil" } }).valid,
        false,
      );
    }
  });
});

describe("[ddbee158] MarketIR link/campaign/outreach traversal protection", () => {
  it("gen-campaign-bundles rejects traversal campaign, tool, audience refs, and campaign IDs", () => {
    const root = makeTempDir("r2-camp-");
    for (const badRef of ["../../secret.json", "../x.json", "/etc/passwd", "C:/x.json", "a\\b.json", "a\0b.json"]) {
      assert.throws(() => resolveCampaignRefPath(root, badRef));
    }
    for (const bad of TRAVERSAL_SLUGS) {
      assert.throws(() => resolveToolRefPath(root, `tool.${bad}`));
      assert.throws(() => resolveAudienceRefPath(root, `aud.${bad}`));
      assert.throws(() => resolveCampaignOutDir(root, `camp.${bad}`));
    }
    assert.throws(() => resolveToolRefPath(root, "badprefix.foo"));
    assert.throws(() => resolveAudienceRefPath(root, "badprefix.foo"));

    const okRef = resolveCampaignRefPath(root, "campaigns/launch.json");
    assert.equal(okRef, path.resolve(root, "campaigns", "launch.json"));
    const okTool = resolveToolRefPath(root, "tool.zip-meta-map");
    assert.equal(okTool.slug, "zip-meta-map");
    assert.equal(okTool.toolPath, path.resolve(root, "zip-meta-map.json"));
    assert.equal(resolveAudienceRefPath(root, "aud.ci-maintainers"), path.resolve(root, "ci-maintainers.json"));
    assert.equal(resolveCampaignOutDir(root, "camp.zip-meta-map.launch").campaignSlug, "zip-meta-map-launch");
  });

  it("gen-links rejects traversal campaign refs and message channels", () => {
    const root = makeTempDir("r2-links-");
    assert.throws(() => resolveLinksCampaignRefPath(root, "../outside.json"));
    assert.throws(() => resolveLinksCampaignRefPath(root, "/etc/passwd"));
    for (const bad of TRAVERSAL_SLUGS) {
      assert.throws(() => validateMessageChannel(bad));
    }
    assert.equal(validateMessageChannel("hn"), "hn");
    assert.equal(validateMessageChannel("x-bluesky"), "x-bluesky");
  });

  it("gen-outreach-run and gen-partner-targets reject traversal slugs and dates", () => {
    const root = makeTempDir("r2-outreach-");
    assert.throws(() =>
      buildOutreachRun(
        { week: "2026-12-29", promotionType: "own", slugs: ["../escape"] },
        { enabled: true },
        { overrides: { "../escape": { publicProof: true } }, marketirDir: root },
      ),
    );
    assert.throws(() => writeSpotlightKit({ items: [] }, "../escape", { root }));
    assert.throws(() => generatePartnerTargets({ date: "../escape", outDir: root }));
  });
});

describe("[914cd9fe] gen-go-links and gen-targets traversal protection", () => {
  it("resolveGoLinkOutDir rejects all traversal identifiers", () => {
    const root = makeTempDir("r2-go-");
    for (const bad of TRAVERSAL_SLUGS) {
      assert.throws(() => resolveGoLinkOutDir(root, bad));
    }
    assert.equal(resolveGoLinkOutDir(root, "zmm-hn"), path.resolve(root, "zmm-hn"));
  });

  it("gen-targets resolvers reject traversal tool slugs, owners, and repos", () => {
    const root = makeTempDir("r2-targets-");
    for (const bad of TRAVERSAL_SLUGS) {
      assert.throws(() => resolveTargetOutDir(root, bad));
      assert.throws(() => resolveTargetToolPath(root, bad));
      assert.throws(() => resolveTargetDraftPath(root, bad, "safe-repo"));
      assert.throws(() => resolveTargetDraftPath(root, "safe-owner", bad));
    }
    assert.equal(resolveTargetOutDir(root, "shipcheck"), path.resolve(root, "shipcheck"));
    assert.equal(resolveTargetDraftPath(root, "acme", "tool-1"), path.resolve(root, "acme--tool-1.md"));
  });

  it("MarketIR site loader rejects traversal slugs", () => {
    clearMarketIrCache();
    assert.equal(getToolBySlug("../../package"), null);
    assert.equal(getToolBySlug("..\\..\\package"), null);
    assert.equal(getToolBySlug("bad\0slug"), null);
  });
});

describe("[26ab716f] ingest-ops batchOutputDir containment", () => {
  it("rejects external absolute paths, .. traversal, null bytes, and escaping symlinks", () => {
    const root = makeTempDir("r2-ops-");
    const artifactDir = path.join(root, "artifact");
    const outsideDir = path.join(root, "outside");
    fs.mkdirSync(artifactDir, { recursive: true });
    fs.mkdirSync(path.join(outsideDir, "batch"), { recursive: true });
    fs.writeFileSync(path.join(outsideDir, "batch", "results.json"), JSON.stringify([{ error: "SECRET_LEAK" }]));

    assert.throws(() => resolveBatchResultsPath(artifactDir, outsideDir), /escapes/);
    assert.throws(() => resolveBatchResultsPath(artifactDir, "../outside"), /invalid path segment|escapes/);
    assert.throws(() => resolveBatchResultsPath(artifactDir, "batch/../../outside"), /invalid path segment|escapes/);
    assert.throws(() => resolveBatchResultsPath(artifactDir, "batch\0evil"), /null bytes/);
    assert.throws(() => resolveBatchResultsPath(artifactDir, artifactDir), /escapes/);

    // Relative contained path works
    assert.equal(
      resolveBatchResultsPath(artifactDir, "batch/2026-12-29"),
      path.resolve(artifactDir, "batch", "2026-12-29", "batch", "results.json"),
    );

    // Symlink escaping artifact root must be rejected
    const linkPath = path.join(artifactDir, "evil-link");
    let created = false;
    try {
      fs.symlinkSync(outsideDir, linkPath);
      created = true;
    } catch {
      // OS may disallow unprivileged symlink creation
    }
    if (created) {
      assert.throws(() => resolveBatchResultsPath(artifactDir, "evil-link"), /symlink|escapes/);
      fs.writeFileSync(
        path.join(artifactDir, "metadata.json"),
        JSON.stringify({ date: "2026-12-29T00:00:00Z", batchOutputDir: "evil-link" }),
      );
      assert.throws(() => buildOpsRecord(artifactDir), /symlink|escapes/);
    }

    fs.writeFileSync(
      path.join(artifactDir, "metadata.json"),
      JSON.stringify({ date: "2026-12-29T00:00:00Z", batchOutputDir: outsideDir }),
    );
    assert.throws(() => buildOpsRecord(artifactDir), /escapes/);
  });
});

describe("[92fc1d56] URL protocol XSS protection", () => {
  it("safeHttpUrl / safeHref / validateUrl / sanitizeExternalUrl block unsafe schemes and control chars", () => {
    for (const bad of UNSAFE_URLS) {
      assert.equal(safeHttpUrl(bad), undefined, `safeHttpUrl must reject ${JSON.stringify(bad)}`);
      assert.equal(safeHref(bad, { allowRelative: true }), undefined, `safeHref must reject ${JSON.stringify(bad)}`);
      assert.equal(sanitizeExternalUrl(bad), null, `sanitizeExternalUrl must reject ${JSON.stringify(bad)}`);
      assert.throws(() => validateUrl(bad), `validateUrl must throw for ${JSON.stringify(bad)}`);
    }
    assert.equal(safeHttpUrl("https://github.com/mcp-tool-shop/mcp-tool-shop"), "https://github.com/mcp-tool-shop/mcp-tool-shop");
    assert.equal(safeHttpUrl("http://example.com"), "http://example.com/");
    assert.equal(safeEvidencePath("../../secret.png"), "/marketir/evidence/secret.png");
    assert.equal(safeEvidencePath(".."), undefined);
  });

  it("validateSubmission rejects javascript:void(0) and control-char URLs", () => {
    for (const bad of UNSAFE_URLS) {
      const res = validateSubmission({
        tool: { name: "Demo", slug: "demo-tool", repo: bad },
        category: "devtools",
        kind: "cli",
        pitch: "A safe demonstration tool for testing validation.",
        goodFor: ["testing"],
        proof: [{ label: "Docs", url: bad, whatItProves: "validation" }],
        maintainer: { handle: "tester" },
      });
      assert.equal(res.valid, false, `expected rejection for ${JSON.stringify(bad)}`);
    }
  });

  it("HomeWorkbench, index, marketir lab, and pulse templates sanitize dynamic hrefs", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../..");
    const workbench = fs.readFileSync(path.join(repoRoot, "site/src/components/HomeWorkbench.astro"), "utf8");
    assert.ok(workbench.includes("safeHref(tool.docsUrl, { allowRelative: true })"));
    assert.ok(!workbench.includes("docs.href = tool.docsUrl;"));

    const marketir = fs.readFileSync(path.join(repoRoot, "site/src/pages/lab/marketir.astro"), "utf8");
    assert.ok(marketir.includes("safeHttpUrl(ev.url)"));
    assert.ok(marketir.includes("safeEvidencePath(ev.path)"));
    assert.ok(!marketir.includes("<a href={ev.url}"));

    const index = fs.readFileSync(path.join(repoRoot, "site/src/pages/index.astro"), "utf8");
    const homeCatalog = fs.readFileSync(path.join(repoRoot, "site/src/lib/home-catalog.ts"), "utf8");
    assert.ok(homeCatalog.includes("safeHttpUrl(rel.url)"));
    assert.ok(homeCatalog.includes("safeHref(proj.docs, { allowRelative: true })"));
    assert.ok(index.includes("safeHttpUrl(repo.url)"));

    const pulse = fs.readFileSync(path.join(repoRoot, "site/src/pages/pulse.astro"), "utf8");
    assert.ok(pulse.includes("safeHttpUrl(log.url)"));
  });
});
