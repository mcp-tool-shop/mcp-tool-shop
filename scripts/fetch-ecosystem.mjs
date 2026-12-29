#!/usr/bin/env node
/**
 * Fetch mcp-tool-shop-org/.github docs/catalog.yaml and write site/src/data/ecosystem.json.
 *
 * The YAML is public. No token required. Regenerated on Daily Refresh so the
 * marketing site tracks the org spec instead of a second hand-maintained list.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { load as yamlLoad, JSON_SCHEMA } from "js-yaml";

export const RAW_URL =
  "https://raw.githubusercontent.com/mcp-tool-shop-org/.github/main/docs/catalog.yaml";
const DEFAULT_OUT = path.join(process.cwd(), "site", "src", "data", "ecosystem.json");

/**
 * Parse ecosystem catalog YAML in-process using js-yaml's strict JSON_SCHEMA.
 * @param {string} yamlText
 * @returns {object}
 */
export function parseCatalogYaml(yamlText) {
  const data = yamlLoad(yamlText, { schema: JSON_SCHEMA });
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("catalog.yaml parsed to non-object value");
  }
  if (!Array.isArray(data.repos) || data.repos.length === 0) {
    throw new Error("catalog.yaml parsed but repos[] is empty");
  }
  return data;
}

/**
 * Fetch catalog.yaml, parse in-process, and write ecosystem.json.
 * @param {{ url?: string, outPath?: string, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<object>}
 */
export async function fetchEcosystem({
  url = RAW_URL,
  outPath = DEFAULT_OUT,
  fetchImpl = fetch,
} = {}) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": "mcp-tool-shop-catalog" },
  });
  if (!res.ok) {
    throw new Error(`fetch catalog.yaml: HTTP ${res.status}`);
  }
  const yamlText = await res.text();
  const data = parseCatalogYaml(yamlText);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(data, null, 2) + "\n");
  return data;
}

async function main() {
  const data = await fetchEcosystem();
  const installable = data.repos.filter((r) => r.install).length;
  console.log(
    `Wrote ${data.repos.length} catalog entries to ${DEFAULT_OUT} (${installable} installable, generated ${data.generated})`
  );
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
