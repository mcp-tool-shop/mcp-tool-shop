export type McpClient = 'claude' | 'cursor' | 'vscode';

export interface StackTool {
  repo: string;
  name?: string;
  kind?: string;
  install?: string | null;
  package?: Record<string, string>;
}

export interface McpServerSpec {
  command: string;
  args: string[];
}

export interface McpConfigResult {
  client: McpClient;
  fileHint: string;
  mcpCount: number;
  skippedNonMcp: string[];
  skippedNoInstall: string[];
  json: string;
}

export function buildMcpServerSpec(tool: StackTool): McpServerSpec | null;
export function buildMcpConfig(tools: StackTool[], client?: McpClient): McpConfigResult;
export function buildInstallScript(tools: StackTool[]): string;
export function encodeStackHash(repos: string[]): string;
export function decodeStackHash(hash: string, validRepos?: Set<string>): string[];
export function releaseEcosystem(project?: StackTool): 'npm' | 'pypi' | 'other';
