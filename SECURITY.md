# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 1.x (latest on `main`) | Yes |
| < 1.0.0 | No |

Only the latest release on `main` receives security fixes.

## Dependency Posture

The root catalog and publishing engine uses Node.js built-in modules (`fs`, `path`, `crypto`, `child_process`) with minimal dependencies (`yazl` for archive generation). The static site in `site/` is built with Astro and deployed as static HTML/CSS/JS with no runtime server, database, or user authentication.

## Data Handling

- Public catalog data comes from the GitHub API, the org ecosystem catalog, and author-reviewed overrides
- Generated HTML/SVG/XML outputs pass through shared escaping and URL protocol validation (`scripts/lib/sanitize.mjs`)
- Trust receipts and vendor snapshots are verified with SHA-256 hashes (`scripts/gen-trust-receipt.mjs`, `scripts/fetch-marketir.mjs`)
- No user accounts, secrets, tokens, or credentials are stored in the site output

## Reporting a Vulnerability

If you discover a security issue, please report it privately — **do not** open a public GitHub issue:

1. **GitHub Security Advisories (preferred)**: [Open a private advisory](https://github.com/mcp-tool-shop/mcp-tool-shop/security/advisories/new)
2. **Email**: [64996768+mcp-tool-shop@users.noreply.github.com](mailto:64996768+mcp-tool-shop@users.noreply.github.com) with subject `[SECURITY] mcp-tool-shop — brief description`

Please include:
- Description of the vulnerability and affected component
- Steps to reproduce or proof of concept
- Potential impact assessment (if known)

## Response SLAs

- **Acknowledgement**: within **48 hours** of report receipt
- **Initial assessment & fix plan**: within **7 days**
- **Target remediation (high/critical)**: within **30 days**
- **Coordinated disclosure**: up to **90 days** from initial report (or earlier once a fix is released)
