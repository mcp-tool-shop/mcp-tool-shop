# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.1] - 2026-12-08

### Security

- Hardened GitHub Actions workflows with SHA-pinned actions, minimal `permissions`,
  and `persist-credentials: false` (#34)
- Added CodeQL analysis, OpenSSF Scorecard workflow, Dependabot configuration, and
  OpenSSF Best Practices badge (#34, #36)
- Expanded `SECURITY.md` with supported versions, dependency posture, data handling,
  and response SLAs (#34)
- Validated `shields.io` badge URL hostnames in `scripts/promotion-readiness.mjs` (#35)
- Added property-based fuzz tests (`tests/unit/fuzz.test.js`) with `fast-check` (#34, #36)

### Fixed

- Kept archived repositories from freezing the site; added Docs links on tool pages
  and refined About wording (#31)
- Tool detail pages show a catalog-verified install command even when the tool is
  not in the MCP registry. Registry membership was proxying "do we own this
  package"; the catalog now answers that directly. 55 pages can render the command,
  not 7.
- Daily Refresh now runs the overrides schema validator before it commits to
  `main`, so a seventh tag cannot sit on the front door until an unrelated PR
  notices.

### Added

- December 2026 newsletter: *AI: Cheap Talk* (Issue 10) (#32)
- The site consumes the org [ecosystem catalog](https://github.com/mcp-tool-shop-org/.github/blob/main/docs/catalog.yaml)
  (`site/src/data/ecosystem.json`). Area, lane, and install commands are applied from that file;
  guessed install commands for packages this organization does not own are stripped.
- Homepage "Start here" paths and `/start/` now follow the five contributor paths in the spec.
- Tools catalog can filter by area (`/tools/?area=mcp-servers`). Area counts on the homepage
  come from the catalog, not the showcase list.
- Start is in the primary navigation.

### Changed

- Updated `world-forge` catalog metadata and stability to `v5.0.0` shipped (#33)
- Homepage proof point is classified repositories (83), not a raw public-repo count that
  included org config and an upstream fork.
- "How we ship" points at the ecosystem specification instead of the Trust Center.
- README featured tools and stack match the live catalog. Dead names (File Compass, Brain-Dev,
  Soundboard Plugin) and the weekly-spotlight header link are gone.

## [1.1.0] - 2026-09-08

### Changed

- Site rewrite: homepage, tools catalog, releases, about, and support pages now describe the
  organization's actual output (MCP servers, training pipelines, media tooling, agent
  infrastructure, developer tooling, games, ledger tools). The weekly-spotlight framing and
  the "Syntropy above all else" tagline are gone.
- Navigation and footer simplified; the footer no longer advertises promo-kit.
- Tools catalog defaults to shipped and in-development repositories, with status, ecosystem,
  language, type, and stability filters. The registry / org-only distinction is no longer
  exposed to visitors, and catalog ghosts (registry entries with no repository) are not rendered.
- Release notes are summarized as plain text: blockquotes, HTML, tables, markdown emphasis and
  links are stripped by the sync script and again at render time for existing data.
- Site title is "MCP Tool Shop"; page titles are suffixed consistently.
- Homepage and About now present the sister organization dogfood-lab (testing-os, study-swarm)
  from a curated `site/src/data/dogfood-lab.json`; the sync pipeline is unchanged.

### Fixed

- Daily Refresh had failed every day since 2026-05-20: `overrides.json` carried keys for
  renamed (`Attestia` to `attestia`), archived (`ai-loadout`, `game-foundry-os`) and removed
  (`creator-studio-os`) repositories, and `collections.json` referenced two of them.
- 53 install commands in `overrides.json` named packages that do not exist or belong to other
  publishers (for example `npm install shipcheck`). Every install command now names a package
  verified on npm or PyPI under this organization; commands with no published package were removed.
- 13 UTF-8 mojibake sequences in editorial taglines.
- Display names for unregistered repositories respect common acronyms ("MCP Voice Soundboard",
  "XRPL Lab") instead of naive title case.

## [1.0.0] - 2026-05-15

### Added

- SHIP_GATE.md and SCORECARD.md for product audit trail
- Security & Data Scope section in README
- CHANGELOG.md
- README badges: CI status, MIT license, Live Site
- "Built by MCP Tool Shop" footer per org convention
- Repo Knowledge DB entry (thesis, architecture, conventions, relationships)

### Changed

- Formalized as v1.0.0 stable marketing platform
- README logo points to canonical brand URL (`mcp-tool-shop-org/brand` raw) instead of repo-local `logo.png`
- Replaced root `logo.png` with the correct mcp-tool-shop toolbox logo (was incorrectly the promo-kit megaphone)
- Updated all live-site links from `mcp-tool-shop.github.io` to canonical `mcptoolshop.com` domain
- Updated test counts in README Proof section (566 = 449 unit + 117 invariant)
