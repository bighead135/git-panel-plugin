import { FileEntry, GitPanelClient, GitSnapshot, InitialPayload, ProjectEntry } from './api.js';
import { renderDiffLines } from './diffView.js';

interface AppState {
  loading: boolean;
  busy: boolean;
  needsRepo: boolean;
  showRepoPicker: boolean;
  recentRepos: string[];
  projects: ProjectEntry[];
  snapshot: GitSnapshot | null;
  activeTab: 'changes' | 'commits';
  commitMessage: string;
  showNewBranch: boolean;
  newBranchName: string;
  stagedCollapsed: boolean;
  changesCollapsed: boolean;
  selectedFile: { path: string; staged: boolean; untracked?: boolean } | null;
  diffText: string | null;
  banner: { kind: 'error' | 'info'; text: string } | null;
}

const state: AppState = {
  loading: true,
  busy: false,
  needsRepo: false,
  showRepoPicker: false,
  recentRepos: [],
  projects: [],
  snapshot: null,
  activeTab: 'changes',
  commitMessage: '',
  showNewBranch: false,
  newBranchName: '',
  stagedCollapsed: false,
  changesCollapsed: false,
  selectedFile: null,
  diffText: null,
  banner: null,
};

const client = new GitPanelClient();
const rootEl = document.getElementById('root')!;

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitFilePath(filePath: string) {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { name: filePath, dir: '' };
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) };
}

function setBanner(kind: 'error' | 'info', text: string) {
  state.banner = { kind, text };
  render();
}

async function runAction(fn: () => Promise<void>) {
  if (state.busy) return;
  state.busy = true;
  state.banner = null;
  render();
  try {
    await fn();
  } catch (err: any) {
    setBanner('error', err?.message || String(err));
  } finally {
    state.busy = false;
    render();
  }
}

async function openRepo(repoPath: string) {
  await runAction(async () => {
    const res = await client.callTool<InitialPayload>('git_open_repo', { repoPath });
    state.snapshot = res.snapshot || null;
    state.recentRepos = res.recentRepos || state.recentRepos;
    state.needsRepo = false;
    state.showRepoPicker = false;
    state.selectedFile = null;
    state.diffText = null;
  });
}

async function refreshSnapshot() {
  if (!state.snapshot) return;
  const repoPath = state.snapshot.repoPath;
  await runAction(async () => {
    const res = await client.callTool<InitialPayload>('git_get_snapshot', { repoPath });
    state.snapshot = res.snapshot || state.snapshot;
    if (state.selectedFile) {
      try {
        const diffRes = await client.callTool<{ diff: string }>('git_get_diff', {
          repoPath,
          filePath: state.selectedFile.path,
          staged: state.selectedFile.staged,
          untracked: !!state.selectedFile.untracked,
        });
        state.diffText = diffRes.diff;
      } catch {
        state.selectedFile = null;
        state.diffText = null;
      }
    }
  });
}

async function selectFile(entry: FileEntry) {
  if (!state.snapshot) return;
  const staged = entry.group === 'staged';
  state.selectedFile = { path: entry.path, staged, untracked: entry.untracked };
  state.diffText = 'Loading diff...';
  render();
  try {
    const res = await client.callTool<{ diff: string }>('git_get_diff', {
      repoPath: state.snapshot.repoPath,
      filePath: entry.path,
      staged,
      untracked: !!entry.untracked,
    });
    state.diffText = res.diff;
  } catch (err: any) {
    state.diffText = err?.message || 'Failed to load diff';
  }
  render();
}

function renderRepoPicker(): string {
  const projectButtons = state.projects
    .map(
      (proj) => `
      <button class="file-row" data-open-recent="${esc(proj.repoPath)}" style="justify-content:space-between;width:100%;">
        <span style="font-weight:500;">${esc(proj.name)}</span>
        <span class="mono" style="font-size:11px;color:var(--color-text-tertiary,#a1a1aa);overflow:hidden;text-overflow:ellipsis;">${esc(proj.repoPath)}</span>
      </button>`,
    )
    .join('');

  const recents = state.recentRepos
    .map(
      (repo) => `
      <button class="file-row" data-open-recent="${esc(repo)}" style="justify-content:flex-start;width:100%;">
        <span class="mono" style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;">${esc(repo)}</span>
      </button>`,
    )
    .join('');

  return `
    <div class="repo-picker-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>Open Git Repository</strong>
        ${state.snapshot ? '<button class="ghost" id="cancel-picker">Close</button>' : ''}
      </div>
      ${
        state.projects.length > 0
          ? `<div style="font-size:11px;font-weight:600;color:var(--color-text-secondary,#a1a1aa);">ANTIGRAVITY PROJECTS</div>
             <div class="recent-list">${projectButtons}</div>`
          : ''
      }
      <div style="font-size:12px;color:var(--color-text-secondary,#a1a1aa);">
        Enter the full folder path of a local Git repository:
      </div>
      <div style="display:flex;gap:6px;">
        <input type="text" id="repo-path-input" placeholder="C:\\path\\to\\your\\repo" style="flex:1;" value="${esc(state.snapshot?.repoPath || '')}" />
        <button id="browse-repo-btn" ${state.busy ? 'disabled' : ''}>Browse...</button>
        <button class="primary" id="open-repo-btn" ${state.busy ? 'disabled' : ''}>Open</button>
      </div>
      ${
        state.recentRepos.length > 0
          ? `<div style="font-size:11px;font-weight:600;color:var(--color-text-secondary,#a1a1aa);margin-top:4px;">RECENT REPOSITORIES</div>
             <div class="recent-list">${recents}</div>`
          : ''
      }
    </div>
  `;
}

function renderFileList(entries: FileEntry[], isStaged: boolean): string {
  if (entries.length === 0) {
    return `<div class="empty-state">${isStaged ? 'No staged changes' : 'Working tree clean'}</div>`;
  }
  return entries
    .map((entry) => {
      const { name, dir } = splitFilePath(entry.path);
      const isSelected =
        state.selectedFile?.path === entry.path && state.selectedFile?.staged === isStaged;
      return `
      <div class="file-row ${isSelected ? 'selected' : ''}" data-file="${esc(entry.path)}" data-staged="${isStaged}" data-untracked="${!!entry.untracked}">
        <div class="file-info" title="${esc(entry.path)}">
          <span class="status-tag status-${esc(entry.status)}">${esc(entry.status)}</span>
          <span class="file-name">${esc(name)}</span>
          ${dir ? `<span class="file-dir">${esc(dir)}</span>` : ''}
        </div>
        <div class="file-actions">
          ${
            isStaged
              ? `<button class="ghost" title="Unstage" data-unstage="${esc(entry.path)}">−</button>`
              : `<button class="ghost" title="Discard changes" data-discard="${esc(entry.path)}" data-untracked="${!!entry.untracked}">↺</button>
                 <button class="ghost" title="Stage" data-stage="${esc(entry.path)}">+</button>`
          }
        </div>
      </div>`;
    })
    .join('');
}

function renderCommits(snap: GitSnapshot): string {
  if (snap.commits.length === 0) {
    return '<div class="empty-state">No commits yet</div>';
  }
  return snap.commits
    .map(
      (c) => `
      <div class="commit-item">
        <div class="commit-subject">${esc(c.subject)}</div>
        <div class="commit-meta">
          <span class="mono">${esc(c.hash)}</span>
          <span>${esc(c.author)}</span>
          <span>${esc(c.relativeTime)}</span>
        </div>
      </div>`,
    )
    .join('');
}

function render() {
  if (state.loading && !state.snapshot && !state.needsRepo) {
    rootEl.innerHTML = '<div class="empty-state" style="margin-top:24px;">Loading Git Source Control...</div>';
    return;
  }

  const bannerHtml = state.banner
    ? `<div class="banner ${state.banner.kind}">
         <span>${esc(state.banner.text)}</span>
         <button class="ghost" id="dismiss-banner">✕</button>
       </div>`
    : '';

  if (state.needsRepo || state.showRepoPicker || !state.snapshot) {
    rootEl.innerHTML = `<div class="app-shell">${bannerHtml}${renderRepoPicker()}</div>`;
    bindEvents();
    return;
  }

  const snap = state.snapshot;
  const branchOptions = snap.branches
    .map(
      (b) =>
        `<option value="${esc(b.name)}" ${b.current ? 'selected' : ''}>${esc(b.name)}</option>`,
    )
    .join('');

  const syncInfo =
    snap.branch.ahead || snap.branch.behind
      ? `<span class="sync-pill">↑${snap.branch.ahead} ↓${snap.branch.behind}</span>`
      : '';

  const mainContent =
    state.activeTab === 'changes'
      ? `
      <div class="commit-box">
        <textarea id="commit-msg" placeholder="Message (Ctrl+Enter to commit)">${esc(state.commitMessage)}</textarea>
        <div class="commit-actions">
          <button class="primary" id="commit-btn" ${state.busy ? 'disabled' : ''}>
            ✓ Commit${snap.staged.length > 0 ? ` (${snap.staged.length})` : ''}
          </button>
          <button id="commit-push-btn" ${state.busy ? 'disabled' : ''} title="Commit & Push">↑ Push</button>
        </div>
      </div>

      <div class="section">
        <div class="section-header">
          <div class="section-title" id="toggle-staged">
            <span>${state.stagedCollapsed ? '▸' : '▾'} Staged Changes</span>
            <span class="count-badge">${snap.staged.length}</span>
          </div>
          ${
            snap.staged.length > 0
              ? `<button class="ghost" id="unstage-all-btn" title="Unstage All">− All</button>`
              : ''
          }
        </div>
        ${state.stagedCollapsed ? '' : `<div class="file-list">${renderFileList(snap.staged, true)}</div>`}
      </div>

      <div class="section">
        <div class="section-header">
          <div class="section-title" id="toggle-changes">
            <span>${state.changesCollapsed ? '▸' : '▾'} Changes</span>
            <span class="count-badge">${snap.changes.length}</span>
          </div>
          ${
            snap.changes.length > 0
              ? `<button class="ghost" id="stage-all-btn" title="Stage All">+ All</button>`
              : ''
          }
        </div>
        ${state.changesCollapsed ? '' : `<div class="file-list">${renderFileList(snap.changes, false)}</div>`}
      </div>
    `
      : renderCommits(snap);

  const diffDrawer =
    state.selectedFile && state.diffText !== null
      ? `
      <div class="diff-drawer">
        <div class="diff-header">
          <span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${esc(state.selectedFile.path)} ${state.selectedFile.staged ? '(Staged)' : ''}
          </span>
          <div style="display:flex;gap:4px;">
            <button class="ghost" id="open-file-pane-btn" title="Open file in side pane">↗ Open</button>
            <button class="ghost" id="close-diff-btn">✕</button>
          </div>
        </div>
        <div class="diff-body">${renderDiffLines(state.diffText)}</div>
      </div>`
      : '';

  rootEl.innerHTML = `
    <div class="app-shell">
      <div class="header">
        <div class="header-top">
          <div class="repo-badge" title="${esc(snap.repoPath)}">
            <span class="repo-name">${esc(snap.repoName)}</span>
            <button class="ghost" id="switch-repo-btn" title="Switch repository">⇄</button>
          </div>
          <div class="icon-actions">
            ${syncInfo}
            <button id="pull-btn" ${state.busy ? 'disabled' : ''} title="Git Pull">↓ Pull</button>
            <button id="push-btn" ${state.busy ? 'disabled' : ''} title="Git Push">↑ Push</button>
            <button id="fetch-btn" ${state.busy ? 'disabled' : ''} title="Git Fetch">Fetch</button>
            <button id="refresh-btn" ${state.busy ? 'disabled' : ''} title="Refresh">↻</button>
          </div>
        </div>
        <div class="branch-row">
          <select id="branch-select" ${state.busy ? 'disabled' : ''} style="flex:1;min-width:120px;">
            ${branchOptions}
          </select>
          <button id="new-branch-toggle" ${state.busy ? 'disabled' : ''}>+ Branch</button>
        </div>
        ${
          state.showNewBranch
            ? `<div style="display:flex;gap:6px;">
                 <input type="text" id="new-branch-input" placeholder="feature/new-branch" style="flex:1;" value="${esc(state.newBranchName)}" />
                 <button class="primary" id="create-branch-btn" ${state.busy ? 'disabled' : ''}>Create</button>
               </div>`
            : ''
        }
      </div>

      ${bannerHtml}

      <div class="tabs">
        <button class="tab-btn ${state.activeTab === 'changes' ? 'active' : ''}" data-tab="changes">
          Changes (${snap.staged.length + snap.changes.length})
        </button>
        <button class="tab-btn ${state.activeTab === 'commits' ? 'active' : ''}" data-tab="commits">
          Commits (${snap.commits.length})
        </button>
      </div>

      <div class="main-scroll">
        ${mainContent}
      </div>

      ${diffDrawer}
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  document.getElementById('dismiss-banner')?.addEventListener('click', () => {
    state.banner = null;
    render();
  });

  document.getElementById('cancel-picker')?.addEventListener('click', () => {
    state.showRepoPicker = false;
    render();
  });

  document.getElementById('open-repo-btn')?.addEventListener('click', () => {
    const input = document.getElementById('repo-path-input') as HTMLInputElement | null;
    if (input?.value.trim()) void openRepo(input.value.trim());
  });

  document.getElementById('browse-repo-btn')?.addEventListener('click', () => {
    void runAction(async () => {
      const res = await client.callTool<InitialPayload & { cancelled?: boolean }>('git_pick_folder', {});
      if (res.cancelled || !res.snapshot) return;
      state.snapshot = res.snapshot;
      state.recentRepos = res.recentRepos || state.recentRepos;
      state.needsRepo = false;
      state.showRepoPicker = false;
      state.selectedFile = null;
      state.diffText = null;
    });
  });

  document.getElementById('repo-path-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = (e.target as HTMLInputElement).value.trim();
      if (val) void openRepo(val);
    }
  });

  document.querySelectorAll<HTMLElement>('[data-open-recent]').forEach((el) => {
    el.addEventListener('click', () => {
      const p = el.dataset.openRecent;
      if (p) void openRepo(p);
    });
  });

  document.getElementById('switch-repo-btn')?.addEventListener('click', () => {
    state.showRepoPicker = true;
    render();
  });

  document.getElementById('refresh-btn')?.addEventListener('click', () => void refreshSnapshot());

  const syncHandler = (action: 'pull' | 'push' | 'fetch') => () => {
    if (!state.snapshot) return;
    const repoPath = state.snapshot.repoPath;
    void runAction(async () => {
      const res = await client.callTool<{ message: string; snapshot: GitSnapshot }>('git_sync', {
        repoPath,
        action,
      });
      state.snapshot = res.snapshot;
      setBanner('info', res.message || `${action} completed`);
    });
  };

  document.getElementById('pull-btn')?.addEventListener('click', syncHandler('pull'));
  document.getElementById('push-btn')?.addEventListener('click', syncHandler('push'));
  document.getElementById('fetch-btn')?.addEventListener('click', syncHandler('fetch'));

  document.getElementById('branch-select')?.addEventListener('change', (e) => {
    const branchName = (e.target as HTMLSelectElement).value;
    if (!state.snapshot || !branchName) return;
    const repoPath = state.snapshot.repoPath;
    void runAction(async () => {
      const res = await client.callTool<{ message: string; snapshot: GitSnapshot }>('git_checkout', {
        repoPath,
        branchName,
        createNew: false,
      });
      state.snapshot = res.snapshot;
      setBanner('info', res.message);
    });
  });

  document.getElementById('new-branch-toggle')?.addEventListener('click', () => {
    state.showNewBranch = !state.showNewBranch;
    render();
  });

  document.getElementById('new-branch-input')?.addEventListener('input', (e) => {
    state.newBranchName = (e.target as HTMLInputElement).value;
  });

  document.getElementById('create-branch-btn')?.addEventListener('click', () => {
    if (!state.snapshot || !state.newBranchName.trim()) return;
    const repoPath = state.snapshot.repoPath;
    const branchName = state.newBranchName.trim();
    void runAction(async () => {
      const res = await client.callTool<{ message: string; snapshot: GitSnapshot }>('git_checkout', {
        repoPath,
        branchName,
        createNew: true,
      });
      state.snapshot = res.snapshot;
      state.showNewBranch = false;
      state.newBranchName = '';
      setBanner('info', res.message);
    });
  });

  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab === 'commits' ? 'commits' : 'changes';
      render();
    });
  });

  const msgEl = document.getElementById('commit-msg') as HTMLTextAreaElement | null;
  msgEl?.addEventListener('input', () => {
    state.commitMessage = msgEl.value;
  });
  msgEl?.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      void doCommit(false);
    }
  });

  const doCommit = async (andPush: boolean) => {
    if (!state.snapshot) return;
    const msg = state.commitMessage.trim();
    if (!msg) {
      setBanner('error', 'Please enter a commit message.');
      return;
    }
    const repoPath = state.snapshot.repoPath;
    const stageAll = state.snapshot.staged.length === 0 && state.snapshot.changes.length > 0;
    await runAction(async () => {
      const res = await client.callTool<{ message: string; snapshot: GitSnapshot }>('git_commit', {
        repoPath,
        message: msg,
        stageAll,
      });
      state.snapshot = res.snapshot;
      state.commitMessage = '';
      state.selectedFile = null;
      state.diffText = null;
      if (andPush) {
        const pushRes = await client.callTool<{ message: string; snapshot: GitSnapshot }>('git_sync', {
          repoPath,
          action: 'push',
        });
        state.snapshot = pushRes.snapshot;
        setBanner('info', 'Committed & pushed');
      } else {
        setBanner('info', 'Committed successfully');
      }
    });
  };

  document.getElementById('commit-btn')?.addEventListener('click', () => void doCommit(false));
  document.getElementById('commit-push-btn')?.addEventListener('click', () => void doCommit(true));

  document.getElementById('toggle-staged')?.addEventListener('click', () => {
    state.stagedCollapsed = !state.stagedCollapsed;
    render();
  });
  document.getElementById('toggle-changes')?.addEventListener('click', () => {
    state.changesCollapsed = !state.changesCollapsed;
    render();
  });

  document.getElementById('stage-all-btn')?.addEventListener('click', () => {
    if (!state.snapshot) return;
    const repoPath = state.snapshot.repoPath;
    void runAction(async () => {
      const res = await client.callTool<{ snapshot: GitSnapshot }>('git_stage', { repoPath });
      state.snapshot = res.snapshot;
    });
  });

  document.getElementById('unstage-all-btn')?.addEventListener('click', () => {
    if (!state.snapshot) return;
    const repoPath = state.snapshot.repoPath;
    void runAction(async () => {
      const res = await client.callTool<{ snapshot: GitSnapshot }>('git_unstage', { repoPath });
      state.snapshot = res.snapshot;
    });
  });

  document.querySelectorAll<HTMLElement>('[data-stage]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.snapshot) return;
      const p = btn.dataset.stage!;
      const repoPath = state.snapshot.repoPath;
      void runAction(async () => {
        const res = await client.callTool<{ snapshot: GitSnapshot }>('git_stage', {
          repoPath,
          paths: [p],
        });
        state.snapshot = res.snapshot;
      });
    });
  });

  document.querySelectorAll<HTMLElement>('[data-unstage]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.snapshot) return;
      const p = btn.dataset.unstage!;
      const repoPath = state.snapshot.repoPath;
      void runAction(async () => {
        const res = await client.callTool<{ snapshot: GitSnapshot }>('git_unstage', {
          repoPath,
          paths: [p],
        });
        state.snapshot = res.snapshot;
      });
    });
  });

  document.querySelectorAll<HTMLElement>('[data-discard]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.snapshot) return;
      const p = btn.dataset.discard!;
      const isUntracked = btn.dataset.untracked === 'true';
      if (!window.confirm(`Discard changes in "${p}"? This cannot be undone.`)) return;
      const repoPath = state.snapshot.repoPath;
      void runAction(async () => {
        const res = await client.callTool<{ snapshot: GitSnapshot }>('git_discard', {
          repoPath,
          trackedPaths: isUntracked ? [] : [p],
          untrackedPaths: isUntracked ? [p] : [],
        });
        state.snapshot = res.snapshot;
        if (state.selectedFile?.path === p) {
          state.selectedFile = null;
          state.diffText = null;
        }
      });
    });
  });

  document.querySelectorAll<HTMLElement>('.file-row[data-file]').forEach((row) => {
    row.addEventListener('click', () => {
      const filePath = row.dataset.file!;
      const staged = row.dataset.staged === 'true';
      const untracked = row.dataset.untracked === 'true';
      void selectFile({
        path: filePath,
        status: 'M',
        group: staged ? 'staged' : 'unstaged',
        untracked,
      });
    });
  });

  document.getElementById('close-diff-btn')?.addEventListener('click', () => {
    state.selectedFile = null;
    state.diffText = null;
    render();
  });

  document.getElementById('open-file-pane-btn')?.addEventListener('click', () => {
    if (!state.snapshot || !state.selectedFile) return;
    const sep = state.snapshot.repoPath.includes('\\') ? '\\' : '/';
    const abs = `${state.snapshot.repoPath}${sep}${state.selectedFile.path.replace(/\//g, sep)}`;
    void client.openFileInPane(abs);
  });
}

async function main() {
  render();
  await client.connect(
    (payload) => {
      state.loading = false;
      state.recentRepos = payload.recentRepos || state.recentRepos;
      state.projects = payload.projects || state.projects;
      if (payload.error) {
        state.banner = { kind: 'error', text: payload.error };
      }
      if (payload.snapshot) {
        state.snapshot = payload.snapshot;
        state.needsRepo = false;
      } else if (payload.needsRepo) {
        state.needsRepo = true;
      }
      render();
    },
    (loading) => {
      state.loading = loading;
      render();
    },
  );
}

void main();
