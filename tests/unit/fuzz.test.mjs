import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import fc from "fast-check";

import {
  validateOverrides,
  VALID_KINDS as OVERRIDE_KINDS,
  VALID_STABILITY,
  VALID_CATEGORIES as OVERRIDE_CATEGORIES,
} from "../../scripts/validate-overrides.mjs";
import {
  validateSubmission,
  validateSubmissionsJson,
  VALID_KINDS,
  VALID_CATEGORIES,
  VALID_STATUSES,
  VALID_LANES,
} from "../../scripts/validate-submissions.mjs";
import { validatePatch } from "../../scripts/apply-control-patch.mjs";
import {
  validateStatusPatch,
  VALID_STATUSES as PATCH_STATUSES,
} from "../../scripts/apply-submission-status.mjs";
import { htmlEsc, escapeXml, validateUrl } from "../../scripts/lib/sanitize.mjs";
import { docsSite, siteLane, applyEcosystem } from "../../scripts/lib/ecosystem.mjs";
import { buildTrustReceipt } from "../../scripts/gen-trust-receipt.mjs";
import { buildPromoWeekReceipt } from "../../scripts/gen-promo-week-receipt.mjs";

const slugArb = fc.stringMatching(/^[a-z0-9][a-z0-9-]{1,24}$/);
const safeShortStrArb = (min, max) =>
  fc.string({ minLength: min, maxLength: max }).filter((s) => s.length >= min);
const httpsUrlArb = fc
  .tuple(fc.stringMatching(/^[a-z0-9-]{1,16}$/), fc.stringMatching(/^[a-z0-9/_-]{0,20}$/))
  .map(([host, path]) => `https://${host}.example.com/${path}`);

describe("fuzz: validateOverrides", () => {
  it("never throws on arbitrary JSON values", () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const res = validateOverrides(input);
        assert.equal(typeof res.valid, "boolean");
        assert.ok(Array.isArray(res.errors));
      }),
      { numRuns: 200 },
    );
  });

  it("accepts well-formed override maps", () => {
    const entryArb = fc.record(
      {
        kind: fc.constantFrom(...OVERRIDE_KINDS),
        stability: fc.constantFrom(...VALID_STABILITY),
        category: fc.constantFrom(...OVERRIDE_CATEGORIES),
        tagline: fc.string({ minLength: 1, maxLength: 90 }),
        tags: fc.array(fc.string({ minLength: 1, maxLength: 20 }), { maxLength: 6 }),
        goodFor: fc.array(fc.string({ minLength: 1, maxLength: 40 }), { maxLength: 4 }),
        notFor: fc.array(fc.string({ minLength: 1, maxLength: 40 }), { maxLength: 3 }),
        screenshotType: fc.constantFrom("real", "placeholder"),
        screenshot: slugArb.map((s) => `/screenshots/${s}.png`),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(fc.dictionary(slugArb, entryArb, { maxKeys: 8 }), (overrides) => {
        const res = validateOverrides(overrides);
        assert.equal(res.valid, true, res.errors.join("; "));
      }),
      { numRuns: 100 },
    );
  });

  it("rejects oversize taglines, tag lists, or non-/screenshots/ paths", () => {
    fc.assert(
      fc.property(
        slugArb,
        fc.string({ minLength: 91, maxLength: 140 }),
        fc.array(fc.string(), { minLength: 7, maxLength: 12 }),
        fc.oneof(fc.integer(), fc.constant("http://evil.example/a.png"), fc.constant("/other/a.png")),
        (slug, longTagline, manyTags, badScreenshot) => {
          const res = validateOverrides({
            [slug]: { tagline: longTagline, tags: manyTags, screenshot: badScreenshot },
          });
          assert.equal(res.valid, false);
          assert.ok(res.errors.length >= 3);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("fuzz: submission validators", () => {
  it("validateSubmission never throws on arbitrary inputs", () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const res = validateSubmission(input);
        assert.equal(typeof res.valid, "boolean");
        assert.ok(Array.isArray(res.errors));
      }),
      { numRuns: 200 },
    );
  });

  it("validateSubmissionsJson never throws on arbitrary inputs", () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const res = validateSubmissionsJson(input);
        assert.equal(typeof res.valid, "boolean");
        assert.ok(Array.isArray(res.errors));
      }),
      { numRuns: 200 },
    );
  });

  it("valid generated submissions pass and bad URLs fail", () => {
    const validSubArb = fc.record({
      tool: fc.record({
        name: safeShortStrArb(1, 60),
        slug: slugArb,
        repo: httpsUrlArb,
      }),
      category: fc.constantFrom(...VALID_CATEGORIES),
      kind: fc.constantFrom(...VALID_KINDS),
      pitch: safeShortStrArb(10, 200),
      goodFor: fc.array(safeShortStrArb(1, 120), { minLength: 1, maxLength: 5 }),
      proof: fc.array(
        fc.record({
          label: safeShortStrArb(1, 40),
          url: httpsUrlArb,
          whatItProves: safeShortStrArb(1, 80),
        }),
        { minLength: 1, maxLength: 3 },
      ),
      maintainer: fc.record({
        handle: safeShortStrArb(1, 30),
      }),
    });

    fc.assert(
      fc.property(validSubArb, (sub) => {
        const res = validateSubmission(sub);
        assert.equal(res.valid, true, res.errors.join("; "));
      }),
      { numRuns: 100 },
    );

    fc.assert(
      fc.property(
        validSubArb,
        fc.constantFrom("http://insecure.example", "javascript:alert(1)", "ftp://files.example", "not-a-url"),
        (sub, badUrl) => {
          sub.tool.repo = badUrl;
          const res = validateSubmission(sub);
          assert.equal(res.valid, false);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("validateSubmissionsJson handles valid status/lane lists and rejects duplicates", () => {
    const itemArb = fc.record({
      slug: slugArb,
      status: fc.constantFrom(...VALID_STATUSES),
      lane: fc.constantFrom(...VALID_LANES),
      submittedAt: fc.constant("2026-01-15T12:00:00Z"),
    });
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 10 }), (items) => {
        const res = validateSubmissionsJson({ submissions: items });
        const uniqueCount = new Set(items.map((i) => i.slug)).size;
        assert.equal(res.valid, uniqueCount === items.length);
      }),
      { numRuns: 100 },
    );
  });
});

describe("fuzz: promotion & governance patch validators", () => {
  it("validatePatch never throws and rejects arrays, protected keys, and prototype keys", () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const res = validatePatch(input);
        assert.equal(typeof res.valid, "boolean");
        assert.ok(Array.isArray(res.errors));
      }),
      { numRuns: 200 },
    );

    fc.assert(
      fc.property(
        fc.constantFrom("governance.json", "promo.json", "promo-queue.json", "experiments.json"),
        fc.constantFrom("schemaVersion", "hardRules", "__proto__", "constructor", "prototype"),
        fc.anything(),
        (file, key, val) => {
          const patch = { [file]: Object.defineProperty({}, key, { value: val, enumerable: true }) };
          const res = validatePatch(patch);
          assert.equal(res.valid, false);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("validatePatch accepts valid bounded governance & promo patches", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 90 }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.constantFrom("off", "shadow", "active"),
        (frozen, maxPromos, cooldown, minCov, mode) => {
          const res = validatePatch({
            "governance.json": {
              decisionsFrozen: frozen,
              maxPromosPerWeek: maxPromos,
              cooldownDaysPerSlug: cooldown,
              minCoverageScore: minCov,
            },
            "promo.json": { enabled: !frozen, learningMode: mode },
          });
          assert.equal(res.valid, true, res.errors.join("; "));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("validateStatusPatch never throws and enforces protected/patchable fields", () => {
    fc.assert(
      fc.property(fc.string(), fc.anything(), (slug, fields) => {
        const res = validateStatusPatch(slug, fields);
        assert.equal(typeof res.valid, "boolean");
        assert.ok(Array.isArray(res.errors));
      }),
      { numRuns: 150 },
    );

    fc.assert(
      fc.property(
        slugArb,
        fc.constantFrom(...PATCH_STATUSES),
        fc.string({ maxLength: 500 }),
        (slug, status, reviewNotes) => {
          const res = validateStatusPatch(slug, { status, reviewNotes });
          assert.equal(res.valid, true, res.errors.join("; "));
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("fuzz: sanitizers & catalog overlay", () => {
  it("htmlEsc and escapeXml match and neutralize HTML special chars", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const escaped = htmlEsc(s);
        assert.equal(escaped, escapeXml(s));
        assert.ok(!escaped.includes("<"));
        assert.ok(!escaped.includes(">"));
        assert.ok(!escaped.includes('"'));
        assert.ok(!escaped.includes("'"));
      }),
      { numRuns: 200 },
    );
  });

  it("validateUrl accepts http/https and rejects dangerous schemes", () => {
    fc.assert(
      fc.property(httpsUrlArb, (url) => {
        const normalized = validateUrl(url);
        assert.ok(normalized.startsWith("https://"));
      }),
      { numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.constantFrom("javascript:", "data:", "vbscript:", "file:", "ftp:"),
        fc.string(),
        (scheme, rest) => {
          assert.throws(() => validateUrl(`${scheme}${rest}`));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("docsSite only permits https on org Pages hosts and applyEcosystem clears unowned installs", () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const res = docsSite(raw);
        if (res !== null) {
          const u = new URL(res);
          assert.equal(u.protocol, "https:");
          assert.ok(
            u.hostname === "mcp-tool-shop-org.github.io" || u.hostname === "dogfood-lab.github.io",
          );
        }
      }),
      { numRuns: 200 },
    );

    fc.assert(
      fc.property(slugArb, fc.string({ minLength: 1, maxLength: 30 }), (name, oldInstall) => {
        const projects = [{ repo: name, install: oldInstall }];
        const ecosystem = {
          repos: [{ name, area: "mcp-core", lane: "shipped", install: null, docs: "http://evil.com" }],
        };
        applyEcosystem(projects, ecosystem);
        assert.equal(projects[0].install, undefined);
        assert.equal(projects[0].docs, undefined);
        assert.equal(projects[0].lane, siteLane("shipped"));
      }),
      { numRuns: 100 },
    );
  });
});

describe("fuzz: SHA-256 receipt hashers", () => {
  it("buildTrustReceipt and buildPromoWeekReceipt produce exact sha256 digests", () => {
    const tmp = mkdtempSync(join(tmpdir(), "fuzz-hash-"));
    try {
      fc.assert(
        fc.property(
          fc.jsonValue(),
          fc.jsonValue(),
          fc.jsonValue(),
          (projectsVal, overridesVal, promoVal) => {
            const pText = JSON.stringify(projectsVal);
            const oText = JSON.stringify(overridesVal);
            const prText = JSON.stringify(promoVal);

            writeFileSync(join(tmp, "projects.json"), pText, "utf8");
            writeFileSync(join(tmp, "overrides.json"), oText, "utf8");
            writeFileSync(join(tmp, "promo.json"), prText, "utf8");

            const receipt = buildTrustReceipt({ dataDir: tmp, root: tmp });
            const expectedProjects = "sha256:" + createHash("sha256").update(pText).digest("hex");
            const expectedOverrides = "sha256:" + createHash("sha256").update(oText).digest("hex");
            const expectedPromo = "sha256:" + createHash("sha256").update(prText).digest("hex");

            assert.equal(receipt.artifactManifest["projects.json"], expectedProjects);
            assert.equal(receipt.artifactManifest["overrides.json"], expectedOverrides);
            assert.equal(receipt.artifactManifest["promo.json"], expectedPromo);

            const weekReceipt = buildPromoWeekReceipt({ dataDir: tmp, publicDir: tmp, week: "2026-12-08" });
            assert.equal(weekReceipt.week, "2026-12-08");
            assert.equal(weekReceipt.inputs.promoDecisionsSha, null);
          },
        ),
        { numRuns: 40 },
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
