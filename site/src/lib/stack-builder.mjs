/**
 * Pure data logic for the mcptoolshop.com Local-First Stack Builder.
 * Shared directly between the Astro storefront UI and Node unit tests.
 */

const SLUG_RE = /^[a-z0-9._-]+$/i;
const MAX_STACK_ITEMS = 24;

/**
 * Derive an MCP stdio server config entry from a real catalog project record.
 * Returns null for non-MCP tools or projects without a verified install command.
 *
 * @param {{ repo: string, kind?: string, install?: string | null, package?: Record<string, string> }} tool
 */
export function buildMcpServerSpec(tool) {
  if (!tool || tool.kind !== 'mcp-server' || !tool.install) return null;
  const raw = String(tool.install).trim();
  if (!raw) return null;

  // npx [-y] <pkg> [...rest]
  const npxMatch = raw.match(/^npx\s+(?:-y\s+)?(\S+)(.*)$/);
  if (npxMatch) {
    const pkg = npxMatch[1];
    const rest = npxMatch[2]
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    return { command: 'npx', args: ['-y', pkg, ...rest] };
  }

  // npm install -g <pkg> -> run via npx -y <pkg>
  const npmMatch = raw.match(/^npm\s+(?:i|install)\s+(?:-g\s+)?(\S+)/);
  if (npmMatch) {
    return { command: 'npx', args: ['-y', npmMatch[1]] };
  }

  // pip install ["pkg[extra]" | pkg] -> uvx
  const pipMatch = raw.match(/^(?:pip|pipx|uv\s+tool\s+install)\s+install\s+["']?([^"'\s]+)["']?/);
  if (pipMatch) {
    const spec = pipMatch[1];
    const basePkg = spec.replace(/\[.*\]$/, '');
    if (spec !== basePkg) {
      return { command: 'uvx', args: ['--from', spec, basePkg] };
    }
    return { command: 'uvx', args: [basePkg] };
  }

  return null;
}

/**
 * Build client-specific MCP configuration JSON for Claude Code/Desktop, Cursor, or VS Code.
 *
 * @param {Array<{ repo: string, name?: string, kind?: string, install?: string | null }>} tools
 * @param {'claude' | 'cursor' | 'vscode'} client
 */
export function buildMcpConfig(tools, client = 'claude') {
  const fileHints = {
    claude: 'claude_desktop_config.json / .mcp.json',
    cursor: '.cursor/mcp.json',
    vscode: '.vscode/mcp.json',
  };
  const safeClient = Object.prototype.hasOwnProperty.call(fileHints, client) ? client : 'claude';
  const servers = {};
  const skippedNonMcp = [];
  const skippedNoInstall = [];

  for (const tool of tools || []) {
    if (!tool || !tool.repo) continue;
    if (tool.kind !== 'mcp-server') {
      skippedNonMcp.push(tool.name || tool.repo);
      continue;
    }
    const spec = buildMcpServerSpec(tool);
    if (!spec) {
      skippedNoInstall.push(tool.name || tool.repo);
      continue;
    }
    servers[tool.repo] =
      safeClient === 'vscode'
        ? { type: 'stdio', command: spec.command, args: spec.args }
        : { command: spec.command, args: spec.args };
  }

  const root = safeClient === 'vscode' ? { servers } : { mcpServers: servers };
  return {
    client: safeClient,
    fileHint: fileHints[safeClient],
    mcpCount: Object.keys(servers).length,
    skippedNonMcp,
    skippedNoInstall,
    json: JSON.stringify(root, null, 2),
  };
}

/**
 * Build a grouped local install script from selected catalog tools.
 * Never fabricates commands for tools lacking verified catalog install metadata.
 *
 * @param {Array<{ repo: string, name?: string, install?: string | null }>} tools
 */
export function buildInstallScript(tools) {
  const groups = {
    npm: [],
    pypi: [],
    cargo: [],
    other: [],
    sourceOnly: [],
  };
  const seen = new Set();

  for (const tool of tools || []) {
    if (!tool || !tool.repo || seen.has(tool.repo)) continue;
    seen.add(tool.repo);
    const cmd = typeof tool.install === 'string' ? tool.install.trim() : '';
    if (!cmd) {
      groups.sourceOnly.push(`# ${tool.name || tool.repo}: https://github.com/mcp-tool-shop-org/${tool.repo}`);
      continue;
    }
    if (/^(npx|npm|pnpm|yarn)\b/.test(cmd)) {
      groups.npm.push(cmd);
    } else if (/^(pip|pipx|uv|uvx|python)\b/.test(cmd)) {
      groups.pypi.push(cmd);
    } else if (/^cargo\b/.test(cmd)) {
      groups.cargo.push(cmd);
    } else {
      groups.other.push(cmd);
    }
  }

  const sections = [];
  if (groups.npm.length) sections.push(`# Node.js / npm\n${groups.npm.join('\n')}`);
  if (groups.pypi.length) sections.push(`# Python / PyPI\n${groups.pypi.join('\n')}`);
  if (groups.cargo.length) sections.push(`# Rust / Cargo\n${groups.cargo.join('\n')}`);
  if (groups.other.length) sections.push(`# Other\n${groups.other.join('\n')}`);
  if (groups.sourceOnly.length) sections.push(`# Source repositories (clone from GitHub)\n${groups.sourceOnly.join('\n')}`);

  if (sections.length === 0) {
    return '# Add tools from the Pathfinder or Featured grid to build your local install script.';
  }
  return sections.join('\n\n');
}

/**
 * Encode selected repo slugs into a clean URL hash fragment.
 * @param {string[]} repos
 */
export function encodeStackHash(repos) {
  const clean = [];
  const seen = new Set();
  for (const r of repos || []) {
    if (typeof r !== 'string') continue;
    const trimmed = r.trim();
    if (!trimmed || !SLUG_RE.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
    if (clean.length >= MAX_STACK_ITEMS) break;
  }
  return clean.length ? `#stack=${clean.join(',')}` : '';
}

/**
 * Decode selected repo slugs from a URL hash fragment, filtered strictly against validRepos.
 * @param {string} hash
 * @param {Set<string>} validRepos
 */
export function decodeStackHash(hash, validRepos) {
  if (typeof hash !== 'string' || !hash) return [];
  const m = hash.match(/(?:^#|&)stack=([^&]+)/);
  if (!m) return [];
  let decoded = '';
  try {
    decoded = decodeURIComponent(m[1]);
  } catch {
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const raw of decoded.split(',')) {
    const slug = raw.trim();
    if (!slug || !SLUG_RE.test(slug) || seen.has(slug)) continue;
    if (validRepos && !validRepos.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
    if (out.length >= MAX_STACK_ITEMS) break;
  }
  return out;
}

/**
 * Classify a release's package ecosystem using its matching catalog project's install command.
 * @param {{ install?: string | null, package?: Record<string, string> } | undefined} project
 * @returns {'npm' | 'pypi' | 'other'}
 */
export function releaseEcosystem(project) {
  if (!project) return 'other';
  if (project.package?.npm) return 'npm';
  if (project.package?.pypi) return 'pypi';
  const cmd = (project.install || '').trim();
  if (/^(npx|npm|pnpm|yarn)\b/.test(cmd)) return 'npm';
  if (/^(pip|pipx|uv|uvx|python)\b/.test(cmd)) return 'pypi';
  return 'other';
}
