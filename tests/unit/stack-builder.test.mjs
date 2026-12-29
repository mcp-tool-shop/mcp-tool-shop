import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildMcpServerSpec,
  buildMcpConfig,
  buildInstallScript,
  encodeStackHash,
  decodeStackHash,
  releaseEcosystem,
} from '../../site/src/lib/stack-builder.mjs';

const projects = JSON.parse(fs.readFileSync('site/src/data/projects.json', 'utf8'));
const byRepo = new Map(projects.map((p) => [p.repo, p]));

describe('stack-builder', () => {
  it('derives stdio specs for real npx, npm -g, and pip MCP servers', () => {
    assert.deepEqual(buildMcpServerSpec(byRepo.get('tool-compass')), {
      command: 'npx',
      args: ['-y', '@mcptoolshop/tool-compass'],
    });
    assert.deepEqual(buildMcpServerSpec(byRepo.get('ollama-intern-mcp')), {
      command: 'npx',
      args: ['-y', 'ollama-intern-mcp'],
    });
    assert.deepEqual(buildMcpServerSpec(byRepo.get('mcp-voice-soundboard')), {
      command: 'uvx',
      args: ['voice-soundboard'],
    });
    assert.deepEqual(buildMcpServerSpec(byRepo.get('repo-knowledge')), {
      command: 'npx',
      args: ['-y', '@mcptoolshop/repo-knowledge'],
    });
    assert.equal(buildMcpServerSpec(byRepo.get('shipcheck')), null);
  });

  it('formats Claude/Cursor mcpServers and VS Code servers with type=stdio', () => {
    const picked = [
      byRepo.get('tool-compass'),
      byRepo.get('mcp-voice-soundboard'),
      byRepo.get('shipcheck'),
    ];
    const claude = buildMcpConfig(picked, 'claude');
    assert.equal(claude.mcpCount, 2);
    assert.deepEqual(claude.skippedNonMcp, ['Shipcheck']);
    const parsedClaude = JSON.parse(claude.json);
    assert.ok(parsedClaude.mcpServers['tool-compass']);
    assert.ok(parsedClaude.mcpServers['mcp-voice-soundboard']);
    assert.equal(parsedClaude.mcpServers['shipcheck'], undefined);

    const vscode = buildMcpConfig(picked, 'vscode');
    const parsedVs = JSON.parse(vscode.json);
    assert.equal(parsedVs.servers['tool-compass'].type, 'stdio');
    assert.equal(vscode.fileHint, '.vscode/mcp.json');
  });

  it('builds grouped install script without inventing commands for source-only repos', () => {
    const script = buildInstallScript([
      byRepo.get('tool-compass'),
      byRepo.get('backpropagate'),
      byRepo.get('world-forge'),
    ]);
    assert.match(script, /# Node\.js \/ npm\nnpx @mcptoolshop\/tool-compass/);
    assert.match(script, /# Python \/ PyPI\npip install backpropagate/);
    assert.match(script, /# Source repositories.*world-forge/s);
  });

  it('encodes and allowlist-decodes shareable URL hashes safely', () => {
    const hash = encodeStackHash(['tool-compass', 'bad<script>', 'shipcheck', 'tool-compass']);
    assert.equal(hash, '#stack=tool-compass,shipcheck');
    const valid = new Set(['tool-compass', 'shipcheck']);
    assert.deepEqual(decodeStackHash('#stack=tool-compass,evil-repo,shipcheck', valid), [
      'tool-compass',
      'shipcheck',
    ]);
    assert.deepEqual(decodeStackHash('#stack=%E0%A4%A', valid), []);
  });

  it('classifies release ecosystems cleanly', () => {
    assert.equal(releaseEcosystem(byRepo.get('tool-compass')), 'npm');
    assert.equal(releaseEcosystem(byRepo.get('comfy-headless')), 'pypi');
    assert.equal(releaseEcosystem({ repo: 'custom', install: null }), 'other');
  });
});
