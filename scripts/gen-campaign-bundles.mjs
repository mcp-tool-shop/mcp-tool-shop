#!/usr/bin/env node

/**
 * Campaign Bundle Generator
 *
 * Produces self-contained campaign bundles from MarketIR campaign data.
 * Each bundle resolves messages, claims, audiences, and GitHub facts
 * into a single deployable package.
 *
 * Output: site/public/campaigns/<campaign-id>/
 *   - bundle.json   (machine-readable, fully resolved)
 *   - README.md     (human-readable execution guide)
 *
 * Usage:
 *   node scripts/gen-campaign-bundles.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertContainedPath,
  assertSafeSlug,
  resolveContainedRelativePath,
} from "./lib/sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const DATA_DIR = path.join(SITE, "src", "data", "marketir");
const FACTS_DIR = path.join(SITE, "src", "data", "github-facts");
const LINKS_PATH = path.join(SITE, "src", "data", "links.json");
const OUTPUT_BASE = path.join(SITE, "public", "campaigns");

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

const CHANNEL_LABELS = {
  web: "Web blurb",
  readme: "README insert",
  hn: "Hacker News post",
  x: "X (Twitter) post",
  linkedin: "LinkedIn post",
  newsletter: "Newsletter",
  presskit: "Press kit",
};

/**
 * Validate and resolve a MarketIR campaign ref strictly under `<dataRoot>`.
 */
export function resolveCampaignRefPath(dataRoot, ref) {
  return resolveContainedRelativePath(dataRoot, ref, { label: "campaign ref" });
}

/**
 * Validate and resolve a MarketIR toolRef (`tool.<slug>`) strictly under `<toolsDir>`.
 */
export function resolveToolRefPath(toolsDir, toolRef) {
  if (typeof toolRef !== "string" || !toolRef.startsWith("tool.")) {
    throw new Error(`Invalid toolRef: ${JSON.stringify(toolRef)}`);
  }
  const slug = assertSafeSlug(toolRef.slice("tool.".length), { label: "toolRef slug" });
  return {
    slug,
    toolPath: assertContainedPath(toolsDir, path.join(toolsDir, `${slug}.json`), {
      label: `toolRef "${toolRef}"`,
    }),
  };
}

/**
 * Validate and resolve a MarketIR audienceRef (`aud.<name>`) strictly under `<audiencesDir>`.
 */
export function resolveAudienceRefPath(audiencesDir, audRef) {
  if (typeof audRef !== "string" || !audRef.startsWith("aud.")) {
    throw new Error(`Invalid audienceRef: ${JSON.stringify(audRef)}`);
  }
  const name = assertSafeSlug(audRef.slice("aud.".length), { label: "audienceRef" });
  return assertContainedPath(audiencesDir, path.join(audiencesDir, `${name}.json`), {
    label: `audienceRef "${audRef}"`,
  });
}

/**
 * Validate and resolve a campaign bundle output directory strictly under `<outputBase>`.
 */
export function resolveCampaignOutDir(outputBase, campaignId) {
  if (
    typeof campaignId !== "string" ||
    !campaignId ||
    campaignId.includes("..") ||
    campaignId.includes("/") ||
    campaignId.includes("\\") ||
    campaignId.includes("\0") ||
    campaignId.includes(":")
  ) {
    throw new Error(`Invalid campaign id: ${JSON.stringify(campaignId)}`);
  }
  const withoutPrefix = campaignId.replace(/^camp\./, "");
  if (!withoutPrefix || !/^[a-z0-9][a-z0-9._-]*$/i.test(withoutPrefix)) {
    throw new Error(`Invalid campaign id: ${JSON.stringify(campaignId)}`);
  }
  const campaignSlug = assertSafeSlug(withoutPrefix.replace(/\./g, "-"), {
    label: "campaign slug",
  });
  return {
    campaignSlug,
    outDir: assertContainedPath(outputBase, path.join(outputBase, campaignSlug), {
      label: `campaign output dir for "${campaignId}"`,
    }),
  };
}

// ─── Load data ────────────────────────────────────────────────────────────────

function main() {
const marketirDataRoot = path.join(DATA_DIR, "data");
const index = readJson(path.join(marketirDataRoot, "marketing.index.json"));
if (!index) {
  console.log("No marketing.index.json found. Nothing to generate.");
  return;
}

const snapshot = readJson(path.join(DATA_DIR, "marketir.snapshot.json"));
const lockShort = snapshot?.lockSha256?.slice(0, 12) || "unknown";

const campaigns = (index.campaigns || [])
  .map((c) => readJson(resolveCampaignRefPath(marketirDataRoot, c.ref)))
  .filter(Boolean);

if (campaigns.length === 0) {
  console.log("No campaigns found. Nothing to generate.");
  return;
}

// Load link registry for go-link references (fail-soft)
const linksData = readJson(LINKS_PATH);
const linkByMessage = new Map();
if (linksData?.links) {
  for (const link of linksData.links) {
    if (link.messageRef) linkByMessage.set(link.messageRef, link.id);
  }
}

// Parse --slugs filter (comma-separated, matches toolRef slug)
const SLUG_FILTER = (() => {
  const idx = process.argv.indexOf("--slugs");
  if (idx === -1 || !process.argv[idx + 1]) return null;
  return new Set(process.argv[idx + 1].split(","));
})();

const filteredCampaigns = SLUG_FILTER
  ? campaigns.filter((c) => SLUG_FILTER.has(c.toolRef?.replace(/^tool\./, "")))
  : campaigns;

console.log(`Generating campaign bundles for: ${filteredCampaigns.map((c) => c.id).join(", ")}\n`);

// ─── Resolve helpers ─────────────────────────────────────────────────────────

const toolsDir = path.join(marketirDataRoot, "tools");
const audiencesDir = path.join(marketirDataRoot, "audiences");

function loadTool(toolRef) {
  const { slug, toolPath } = resolveToolRefPath(toolsDir, toolRef);
  return { slug, data: readJson(toolPath) };
}

function loadAudience(audRef) {
  const audPath = resolveAudienceRefPath(audiencesDir, audRef);
  return readJson(audPath);
}

// ─── Generate ─────────────────────────────────────────────────────────────────

for (const campaign of filteredCampaigns) {
  const { slug, data: tool } = loadTool(campaign.toolRef);
  if (!tool) {
    console.warn(`  ⚠ No tool data for ${campaign.toolRef}, skipping campaign ${campaign.id}.`);
    continue;
  }

  const factsPath = assertContainedPath(FACTS_DIR, path.join(FACTS_DIR, `${slug}.json`), {
    label: `github-facts path for "${slug}"`,
  });
  const facts = readJson(factsPath);

  // Build claim lookup
  const claimMap = new Map();
  for (const claim of tool.claims || []) {
    claimMap.set(claim.id, claim);
  }

  // Build message lookup
  const msgMap = new Map();
  for (const msg of tool.messages || []) {
    msgMap.set(msg.id, msg);
  }

  // Resolve audiences
  const audiences = (campaign.audienceRefs || [])
    .map((ref) => loadAudience(ref))
    .filter(Boolean);

  // Resolve phases with messages and claims
  const resolvedPhases = (campaign.phases || []).map((phase) => {
    const messages = (phase.messageRefs || []).map((ref) => {
      const msg = msgMap.get(ref);
      if (!msg) return { id: ref, resolved: false };

      const claims = (msg.claimRefs || []).map((cRef) => {
        const claim = claimMap.get(cRef);
        return claim
          ? { id: claim.id, status: claim.status, statement: claim.statement }
          : { id: cRef, status: "unresolved", statement: null };
      });

      const goId = linkByMessage.get(msg.id);
      return {
        id: msg.id,
        resolved: true,
        channel: msg.channel,
        tone: msg.tone,
        text: msg.text,
        constraints: msg.constraints || null,
        goLink: goId ? `/go/${goId}/` : null,
        claims,
      };
    });

    return {
      name: phase.name,
      channels: phase.channels,
      notes: phase.notes || null,
      messages,
    };
  });

  const generatedAt = new Date().toISOString();

  // ── Campaign output directory ────────────────────────────────────────────

  // Use campaign slug (e.g. "zmm-launch" from "camp.zip-meta-map.launch" → file was zmm-launch.json)
  const { campaignSlug, outDir } = resolveCampaignOutDir(OUTPUT_BASE, campaign.id);
  fs.mkdirSync(outDir, { recursive: true });

  // ── bundle.json ──────────────────────────────────────────────────────────

  const bundle = {
    campaignId: campaign.id,
    campaignName: campaign.name,
    tool: {
      slug,
      name: tool.name,
      tagline: tool.positioning?.oneLiner || "",
    },
    audiences: audiences.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      painPoints: a.painPoints || [],
    })),
    phases: resolvedPhases,
    githubFacts: facts
      ? {
          stars: facts.stars,
          forks: facts.forks,
          latestRelease: facts.latestRelease || null,
          license: facts.license,
          releasesLast90d: facts.releasesLast90d,
          communityHealth: facts.communityHealth || null,
          observedAt: facts.fetchedAt,
        }
      : null,
    generatedAt,
    sourcelock: lockShort,
  };

  const bundleText = JSON.stringify(bundle, null, 2) + "\n";
  const bundlePath = assertContainedPath(outDir, path.join(outDir, "bundle.json"), {
    label: `campaign bundle.json for "${campaignSlug}"`,
  });
  fs.writeFileSync(bundlePath, bundleText, "utf8");
  console.log(`  wrote ${campaignSlug}/bundle.json`);

  // ── README.md ────────────────────────────────────────────────────────────

  const lines = [];
  lines.push(`# Campaign: ${campaign.name}`);
  lines.push("");
  lines.push(`**Tool:** ${tool.name} — ${tool.positioning?.oneLiner || ""}`);
  lines.push("");

  // Audiences
  if (audiences.length > 0) {
    lines.push("## Target audiences");
    lines.push("");
    for (const aud of audiences) {
      lines.push(`### ${aud.name}`);
      lines.push("");
      lines.push(aud.description);
      lines.push("");
      if (aud.painPoints?.length > 0) {
        lines.push("Pain points:");
        for (const pp of aud.painPoints) {
          lines.push(`- ${pp}`);
        }
        lines.push("");
      }
    }
  }

  // GitHub facts summary
  if (facts) {
    lines.push("## GitHub snapshot");
    lines.push("");
    if (facts.latestRelease) {
      lines.push(`- **Latest release:** ${facts.latestRelease.tag} (${facts.latestRelease.publishedAt?.split("T")[0] || "n/a"})`);
    }
    lines.push(`- **Stars:** ${facts.stars} | **Forks:** ${facts.forks} | **License:** ${facts.license || "unknown"}`);
    lines.push(`- **Releases (last 90d):** ${facts.releasesLast90d}`);
    lines.push(`- _Observed at: ${facts.fetchedAt}_`);
    lines.push("");
  }

  // Phases
  lines.push("## Execution phases");
  lines.push("");

  for (let i = 0; i < resolvedPhases.length; i++) {
    const phase = resolvedPhases[i];
    lines.push(`### Phase ${i + 1}: ${phase.name}`);
    lines.push("");
    lines.push(`**Channels:** ${phase.channels.join(", ")}`);
    if (phase.notes) lines.push(`**Notes:** ${phase.notes}`);
    lines.push("");

    for (const msg of phase.messages) {
      if (!msg.resolved) {
        lines.push(`- _Unresolved message: \`${msg.id}\`_`);
        lines.push("");
        continue;
      }

      const label = CHANNEL_LABELS[msg.channel] || msg.channel;
      const goId = linkByMessage.get(msg.id);
      lines.push(`#### ${label}`);
      lines.push("");
      lines.push("```");
      lines.push(msg.text);
      if (goId) {
        lines.push("");
        lines.push(`Source: mcptoolshop.com/go/${goId}`);
      }
      lines.push("```");
      lines.push("");
      if (goId) {
        lines.push(`_Tracked link: [mcptoolshop.com/go/${goId}](https://mcptoolshop.com/go/${goId}/)_`);
        lines.push("");
      }

      // Constraints
      if (msg.constraints) {
        const parts = [];
        if (msg.constraints.maxChars) parts.push(`max ${msg.constraints.maxChars} chars (${msg.text.length} used)`);
        if (msg.constraints.notes) parts.push(msg.constraints.notes);
        if (parts.length > 0) {
          lines.push(`_${parts.join(" | ")}_`);
          lines.push("");
        }
      }

      // Claims backing this message
      if (msg.claims?.length > 0) {
        lines.push("Claims backing this message:");
        for (const c of msg.claims) {
          if (c.statement) {
            lines.push(`- \`${c.id}\` (${c.status}): ${c.statement}`);
          } else {
            lines.push(`- \`${c.id}\` (unresolved)`);
          }
        }
        lines.push("");
      }
    }
  }

  // Footer
  lines.push("---");
  lines.push("");
  lines.push(`_Generated from MarketIR${facts ? " + GitHub facts" : ""} (lock: ${lockShort}) at ${generatedAt}_`);
  if (facts) {
    lines.push("");
    lines.push("_GitHub data is non-authoritative and time-stamped. Verify at source._");
  }
  lines.push("");

  const readmeText = lines.join("\n");
  const readmePath = assertContainedPath(outDir, path.join(outDir, "README.md"), {
    label: `campaign README.md for "${campaignSlug}"`,
  });
  fs.writeFileSync(readmePath, readmeText, "utf8");
  console.log(`  wrote ${campaignSlug}/README.md`);
}

console.log(`\nDone. ${campaigns.length} campaign bundle(s) generated.`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main();
}
