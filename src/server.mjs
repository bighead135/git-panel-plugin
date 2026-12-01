import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  checkoutBranch,
  commitChanges,
  discardFiles,
  getFileDiff,
  getGitSnapshot,
  resolveRepoRoot,
  stageFiles,
  syncRepo,
  unstageFiles,
} from './gitService.mjs';
import { detectActiveProjectId, loadAntigravityProjects } from './antigravityProjects.mjs';
import { StateStore } from './stateStore.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://git-panel/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

async function getWorkspaceRoots() {
  try {
    const res = await Promise.race([
      server.server.listRoots(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1000)),
    ]);
    const roots = Array.isArray(res?.roots) ? res.roots : [];
    return roots
      .map((r) => {
        try {
          return r?.uri?.startsWith('file://') ? fileURLToPath(r.uri) : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function pickFolderNative() {
  if (process.platform !== 'win32') return null;
  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dlg.Description = "Select a Git repository folder"',
    '$dlg.UseDescriptionForTitle = $true',
    'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
  ].join('; ');
  const { stdout } = await execFileAsync(
    'powershell',
    ['-NoProfile', '-STA', '-Command', psScript],
    { windowsHide: false, timeout: 60000 },
  );
  const picked = stdout.trim();
  return picked || null;
}

function getArgValue(flag) {
  const prefix = `${flag}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

const dataDir = getArgValue('--data_dir') || process.env.PLUGIN_DATA || path.join(PLUGIN_ROOT, '.data');
const stateStore = new StateStore(dataDir);

function okResult(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

function errResult(error) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent: { error: message },
  };
}

const server = new McpServer(
  { name: 'git-panel', version: '1.0.0' },
  { capabilities: { resources: {}, tools: {} } },
);

server.registerResource(
  'git-panel-ui',
  APP_URI,
  {
    title: 'Git Source Control UI',
    description: 'Interactive Git Source Control panel',
    mimeType: APP_MIME,
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const htmlPath = process.env.GIT_PANEL_APP_HTML || path.join(PLUGIN_ROOT, 'dist', 'app.html');
    const html = await readFile(htmlPath, 'utf8');
    return {
      contents: [{ uri: APP_URI, mimeType: APP_MIME, text: html }],
    };
  },
);

server.registerTool(
  'open_git_panel',
  {
    title: 'Git Source Control',
    description: 'Open the visual Git Source Control panel for a repository.',
    inputSchema: {
      repoPath: z.string().optional().describe('Optional path to a Git repository folder.'),
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Git' },
          { type: 'global', title: 'Git' },
        ],
      },
    },
  },
  async ({ repoPath } = {}) => {
    try {
      const [state, workspaceRoots, projects, activeProjectId] = await Promise.all([
        stateStore.load(),
        getWorkspaceRoots(),
        loadAntigravityProjects(),
        detectActiveProjectId(),
      ]);

      const activeProject = activeProjectId
        ? projects.find((p) => p.id === activeProjectId)
        : null;

      const candidates = [
        repoPath,
        ...workspaceRoots,
        activeProject?.repoPath,
        process.cwd(),
        state.lastRepoPath,
        projects[0]?.repoPath,
      ].filter(Boolean);
      let resolvedRoot = null;
      for (const candidate of candidates) {
        resolvedRoot = await resolveRepoRoot(candidate);
        if (resolvedRoot) break;
      }

      if (!resolvedRoot) {
        return okResult(
          'No active Git repository detected. Enter a repository folder path in the Git panel.',
          {
            needsRepo: true,
            recentRepos: state.recentRepos,
            projects,
            cwd: process.cwd(),
          },
        );
      }

      const nextState = await stateStore.recordRepo(resolvedRoot);
      const snapshot = await getGitSnapshot(resolvedRoot);
      return okResult(
        `Git panel opened for ${snapshot.repoName} (${snapshot.branch.name}): ${snapshot.staged.length} staged, ${snapshot.changes.length} unstaged/untracked.`,
        {
          needsRepo: false,
          recentRepos: nextState.recentRepos,
          projects,
          snapshot,
        },
      );
    } catch (err) {
      return errResult(err);
    }
  },
);

const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'git_pick_folder',
  {
    title: 'Browse Folder',
    description: 'Open native folder picker to select a Git repository.',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    try {
      const picked = await pickFolderNative();
      if (!picked) {
        return okResult('Cancelled', { cancelled: true });
      }
      const root = await resolveRepoRoot(picked);
      if (!root) {
        return errResult(new Error(`"${picked}" is not a valid Git repository folder.`));
      }
      const nextState = await stateStore.recordRepo(root);
      const snapshot = await getGitSnapshot(root);
      return okResult(`Opened ${snapshot.repoName}`, {
        needsRepo: false,
        recentRepos: nextState.recentRepos,
        snapshot,
      });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_open_repo',
  {
    title: 'Open Git Repository',
    description: 'Open a specific Git repository path from the UI.',
    inputSchema: { repoPath: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath }) => {
    try {
      const root = await resolveRepoRoot(repoPath);
      if (!root) {
        return errResult(new Error(`"${repoPath}" is not a valid Git repository folder.`));
      }
      const nextState = await stateStore.recordRepo(root);
      const snapshot = await getGitSnapshot(root);
      return okResult(`Opened ${snapshot.repoName}`, {
        needsRepo: false,
        recentRepos: nextState.recentRepos,
        snapshot,
      });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_get_snapshot',
  {
    title: 'Get Git Snapshot',
    description: 'Refresh Git status, branches, and recent commits.',
    inputSchema: { repoPath: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath }) => {
    try {
      const state = await stateStore.load();
      const snapshot = await getGitSnapshot(repoPath);
      return okResult(`Refreshed ${snapshot.repoName}`, {
        needsRepo: false,
        recentRepos: state.recentRepos,
        snapshot,
      });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_get_diff',
  {
    title: 'Get File Diff',
    description: 'Get unified diff for a changed file.',
    inputSchema: {
      repoPath: z.string(),
      filePath: z.string(),
      staged: z.boolean().optional(),
      untracked: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, filePath, staged = false, untracked = false }) => {
    try {
      const diff = await getFileDiff(repoPath, filePath, { staged, untracked });
      return okResult(`Diff for ${filePath}`, { filePath, staged, diff });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_stage',
  {
    title: 'Stage Files',
    description: 'Stage specific files or all files.',
    inputSchema: {
      repoPath: z.string(),
      paths: z.array(z.string()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, paths }) => {
    try {
      await stageFiles(repoPath, paths);
      const snapshot = await getGitSnapshot(repoPath);
      return okResult('Staged changes', { snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_unstage',
  {
    title: 'Unstage Files',
    description: 'Unstage specific files or all files.',
    inputSchema: {
      repoPath: z.string(),
      paths: z.array(z.string()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, paths }) => {
    try {
      await unstageFiles(repoPath, paths);
      const snapshot = await getGitSnapshot(repoPath);
      return okResult('Unstaged changes', { snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_discard',
  {
    title: 'Discard Changes',
    description: 'Discard working tree changes for selected files.',
    inputSchema: {
      repoPath: z.string(),
      trackedPaths: z.array(z.string()).optional(),
      untrackedPaths: z.array(z.string()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, trackedPaths = [], untrackedPaths = [] }) => {
    try {
      await discardFiles(repoPath, trackedPaths, untrackedPaths);
      const snapshot = await getGitSnapshot(repoPath);
      return okResult('Discarded changes', { snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_commit',
  {
    title: 'Commit Changes',
    description: 'Commit staged changes with a message.',
    inputSchema: {
      repoPath: z.string(),
      message: z.string(),
      stageAll: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, message, stageAll = false }) => {
    try {
      const output = await commitChanges(repoPath, message, { stageAll });
      const snapshot = await getGitSnapshot(repoPath);
      return okResult(output, { message: output, snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_checkout',
  {
    title: 'Checkout Branch',
    description: 'Switch to an existing branch or create a new one.',
    inputSchema: {
      repoPath: z.string(),
      branchName: z.string(),
      createNew: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, branchName, createNew = false }) => {
    try {
      const output = await checkoutBranch(repoPath, branchName, { createNew });
      const snapshot = await getGitSnapshot(repoPath);
      return okResult(output, { message: output, snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

server.registerTool(
  'git_sync',
  {
    title: 'Sync Repository',
    description: 'Run git pull, push, or fetch.',
    inputSchema: {
      repoPath: z.string(),
      action: z.enum(['pull', 'push', 'fetch']),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repoPath, action }) => {
    try {
      const output = await syncRepo(repoPath, action);
      const snapshot = await getGitSnapshot(repoPath);
      return okResult(output, { message: output, snapshot });
    } catch (err) {
      return errResult(err);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
