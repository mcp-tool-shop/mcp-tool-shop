/**
 * Apply the org ecosystem catalog to marketing-site projects.
 *
 * catalog.yaml (published as ecosystem.json) is canonical for:
 *   - whether an install command is ours
 *   - lane (shipped = latest tag >= v1.0.0)
 *   - primary area
 *   - the repository's docs site (landing page and handbook)
 *
 * Editorial overrides still win on tagline, screenshots, kind, etc.
 * They do not win on install: a guessed command for a stranger's package
 * is how `npm install motif` reached the live catalog.
 */

import fs from "node:fs";
import path from "node:path";

export const ECOSYSTEM_SPEC_URL =
  "https://github.com/mcp-tool-shop-org/.github/blob/main/docs/ECOSYSTEM.md";

export const PATH_QUESTIONS = {
  "a-mcp-servers": "I want to build MCP servers",
  "b-ai-agents": "I want to build AI agents",
  "c-game-tooling": "I want to build game tooling",
  "d-verification": "I want verification and testing",
  "e-local-ai": "I want local AI workflows",
};

/**
 * The catalog's `docs` is the repository's GitHub homepage. Most point at the
 * repository's own Pages site (landing page and handbook). A homepage that
 * points anywhere else, such as a registry page, is not documentation, so only
 * the organizations' Pages sites get a Docs link.
 */
const DOCS_HOSTS = new Set(["mcp-tool-shop-org.github.io", "dogfood-lab.github.io"]);

export function docsSite(url) {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && DOCS_HOSTS.has(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

/** Catalog lane → the vocabulary /tools/ already filters on. */
export function siteLane(catalogLane) {
  if (catalogLane === "shipped") return "shipped";
  if (catalogLane === "in-development") return "active_lab";
  if (catalogLane === "archive") return "seed_vault";
  return catalogLane;
}

export function loadEcosystem(dataDir) {
  const p = path.join(dataDir, "ecosystem.json");
  if (!fs.existsSync(p)) {
    throw new Error(`missing ${p} — run: node scripts/fetch-ecosystem.mjs`);
  }
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/**
 * Check whether an editorial install override targets a package explicitly
 * verified as ours in the catalog entry's `package` map (for example, keeping
 * `pip install backpropagate` on a dual-published Python library when the
 * catalog also lists an `@mcptoolshop/backpropagate` npm launcher).
 */
export function isVerifiedInstall(install, pkg) {
  if (typeof install !== "string" || !pkg || typeof pkg !== "object") return false;
  const cmd = install.trim();
  if (!cmd) return false;
  const tokens = cmd.split(/\s+/);
  const bin = tokens[0];
  const hasPkgToken = (expected) => {
    if (typeof expected !== "string" || !expected) return false;
    return tokens.slice(1).some((tok) => {
      const cleaned = tok.replace(/^['"]|['"]$/g, "");
      return (
        cleaned === expected ||
        cleaned.startsWith(`${expected}[`) ||
        cleaned.startsWith(`${expected}==`) ||
        cleaned.startsWith(`${expected}@`)
      );
    });
  };
  if (pkg.pypi && /^(pip|pip3|pipx|uv|uvx)$/.test(bin) && hasPkgToken(pkg.pypi)) {
    return true;
  }
  if (pkg.npm && /^(npm|npx|pnpm|yarn)$/.test(bin) && hasPkgToken(pkg.npm)) {
    return true;
  }
  if (pkg.cargo && bin === "cargo" && hasPkgToken(pkg.cargo)) {
    return true;
  }
  if (pkg.nuget && bin === "dotnet" && hasPkgToken(pkg.nuget)) {
    return true;
  }
  if (pkg.homebrew && bin === "brew" && hasPkgToken(pkg.homebrew)) {
    return true;
  }
  if ((pkg.container || pkg.ghcr) && /^(docker|podman)$/.test(bin) && hasPkgToken(pkg.container || pkg.ghcr)) {
    return true;
  }
  return false;
}

/**
 * Mutates `projects` in place. Returns a small report for logs/tests.
 */
export function applyEcosystem(projects, ecosystem) {
  const byName = new Map((ecosystem.repos || []).map((r) => [r.name, r]));
  let applied = 0;
  let installsSet = 0;
  let installsCleared = 0;
  const unknown = [];

  for (const p of projects) {
    const entry = byName.get(p.repo);
    if (!entry) {
      if (p.repo && p.repo !== ".github") unknown.push(p.repo);
      continue;
    }
    p.area = entry.area;
    if (entry.also && entry.also.length) p.also = entry.also;
    else delete p.also;
    p.lane = siteLane(entry.lane);
    p.catalogLane = entry.lane;
    if (entry.install) {
      if (!isVerifiedInstall(p.install, entry.package)) {
        if (p.install !== entry.install) installsSet += 1;
        p.install = entry.install;
      }
    } else if (p.install) {
      delete p.install;
      installsCleared += 1;
    }
    if (entry.package) p.package = entry.package;
    else delete p.package;
    const docs = docsSite(entry.docs);
    if (docs) p.docs = docs;
    else delete p.docs;
    p.catalogued = true;
    applied += 1;
  }

  return {
    applied,
    installsSet,
    installsCleared,
    catalogued: (ecosystem.repos || []).length,
    unknown: unknown.filter((n) => n !== "mcp-registry"),
  };
}
