import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  KEPT_OVERRIDES,
  describePrune,
  pruneLeftovers,
  retiredRepos,
} from "../../scripts/lib/prune-leftovers.mjs";

const projects = [
  { repo: "roll", screenshot: "/screenshots/roll.png" },
  { repo: "motif" },
  // An archived registry tool stays listed, marked deprecated.
  { repo: "old-registry-tool", deprecated: true },
];

describe("retiredRepos", () => {
  it("names archived and skipped repositories that are no longer projects", () => {
    const retired = retiredRepos({
      projects,
      archivedRepos: new Set(["schumann-surface", "old-registry-tool"]),
      ignoredRepos: new Set(["mcp-registry", "mcp-tool-registry"]),
    });
    assert.deepEqual([...retired].sort(), ["mcp-registry", "mcp-tool-registry", "schumann-surface"]);
  });

  it("is empty when nothing was archived or skipped", () => {
    const retired = retiredRepos({ projects, archivedRepos: new Set(), ignoredRepos: new Set() });
    assert.equal(retired.size, 0);
  });
});

describe("pruneLeftovers", () => {
  const overrides = {
    roll: { tagline: "Dice", screenshot: "/screenshots/roll.png" },
    "schumann-surface": { tagline: "A surface", needsHumanReview: true },
    "ai-eyes-mcp": { tagline: "Eyes", screenshot: "/screenshots/ai-eyes-mcp.png" },
    "mcp-registry": { tagline: "A fork" },
    "mcp-tool-registry": { tagline: "The registry" },
    "rol": { tagline: "A typo of roll" },
  };
  const collections = [
    { id: "mcp-servers", repos: ["ai-eyes-mcp", "motif"] },
    { id: "games", repos: ["roll", "motif"] },
  ];
  const gallery = {
    asOf: "2026-11-13",
    items: [
      { slug: "roll", path: "/screenshots/roll.png" },
      { slug: "ai-eyes-mcp", path: "/screenshots/ai-eyes-mcp.png" },
    ],
  };
  const retired = new Set(["schumann-surface", "ai-eyes-mcp", "mcp-registry", "mcp-tool-registry"]);

  it("drops the override, collection entry, gallery entry and screenshot of a retired repository", () => {
    const out = pruneLeftovers({ overrides, collections, gallery, projects, retired });
    assert.equal(out.changed, true);
    assert.deepEqual(out.report.overrides, ["schumann-surface", "ai-eyes-mcp", "mcp-registry"]);
    assert.deepEqual(out.report.collections, ["mcp-servers -> ai-eyes-mcp"]);
    assert.deepEqual(out.report.gallery, ["ai-eyes-mcp"]);
    assert.deepEqual(out.report.screenshots, ["ai-eyes-mcp.png"]);
    assert.deepEqual(Object.keys(out.overrides), ["roll", "mcp-tool-registry", "rol"]);
    assert.deepEqual(out.collections[0].repos, ["motif"]);
    assert.deepEqual(out.gallery.items.map((i) => i.slug), ["roll"]);
    assert.equal(out.gallery.asOf, "2026-11-13");
  });

  it("keeps the registry repository's override although it is on the skip list", () => {
    assert.ok(KEPT_OVERRIDES.has("mcp-tool-registry"));
    const out = pruneLeftovers({ overrides, collections, gallery, projects, retired });
    assert.deepEqual(out.overrides["mcp-tool-registry"], { tagline: "The registry" });
  });

  it("leaves a key that matches no retired repository for the invariants to report", () => {
    const out = pruneLeftovers({ overrides, collections, gallery, projects, retired });
    assert.ok("rol" in out.overrides);
  });

  it("does not modify its inputs", () => {
    const before = JSON.stringify({ overrides, collections, gallery });
    pruneLeftovers({ overrides, collections, gallery, projects, retired });
    assert.equal(JSON.stringify({ overrides, collections, gallery }), before);
  });

  it("returns the same collection and gallery objects when they hold nothing retired", () => {
    const out = pruneLeftovers({
      overrides,
      collections,
      gallery,
      projects,
      retired: new Set(["schumann-surface"]),
    });
    assert.equal(out.collections[0], collections[0]);
    assert.equal(out.collections[1], collections[1]);
    assert.equal(out.gallery, gallery);
    assert.deepEqual(out.report.overrides, ["schumann-surface"]);
    assert.deepEqual(out.report.screenshots, []);
  });

  it("keeps a screenshot that a remaining project or override still uses", () => {
    const shared = {
      roll: { screenshot: "/screenshots/shared.png" },
      "ai-eyes-mcp": { screenshot: "/screenshots/shared.png" },
    };
    const out = pruneLeftovers({
      overrides: shared,
      collections: [],
      gallery: { items: [] },
      projects: [{ repo: "roll", screenshot: "/screenshots/shared.png" }],
      retired: new Set(["ai-eyes-mcp"]),
    });
    assert.deepEqual(out.report.overrides, ["ai-eyes-mcp"]);
    assert.deepEqual(out.report.screenshots, []);
  });

  it("changes nothing when no repository is retired", () => {
    const out = pruneLeftovers({ overrides, collections, gallery, projects, retired: new Set() });
    assert.equal(out.changed, false);
    assert.deepEqual(out.overrides, overrides);
    assert.equal(out.gallery, gallery);
    assert.equal(describePrune(out.report), null);
  });

  it("copes with missing files", () => {
    const out = pruneLeftovers({
      overrides: undefined,
      collections: undefined,
      gallery: null,
      projects: undefined,
      retired: new Set(["x"]),
    });
    assert.equal(out.changed, false);
    assert.deepEqual(out.overrides, {});
    assert.deepEqual(out.collections, []);
    assert.equal(out.gallery, null);
  });
});

describe("describePrune", () => {
  it("lists what was dropped on one line", () => {
    const line = describePrune({
      overrides: ["ai-eyes-mcp"],
      collections: ["mcp-servers -> ai-eyes-mcp"],
      gallery: ["ai-eyes-mcp"],
      screenshots: ["ai-eyes-mcp.png"],
    });
    assert.equal(
      line,
      "overrides: ai-eyes-mcp; collections: mcp-servers -> ai-eyes-mcp; gallery: ai-eyes-mcp; screenshots: ai-eyes-mcp.png"
    );
  });
});
