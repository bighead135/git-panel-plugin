# Git Source Control (`git-panel`)

A visual **Git Source Control** UI plugin (MCP App) for **Google Antigravity**, running right inside the side pane or sidebar.

## Features

- **Auto-detect Repository**: Automatically detects your active Antigravity project or workspace Git repository, with 1-click switching across projects.
- **Stage / Unstage / Discard**: Stage or unstage individual files or all changes, and discard working tree changes with confirmation.
- **Inline Diff Viewer**: Inspect color-coded unified diffs (`+` / `-` / `@@`) and jump to files in the side pane.
- **Commit & Sync**: Write commit messages (`Ctrl+Enter` to commit), Commit & Push, Pull, Fetch, and switch or create branches.
- **Commit History**: View the 20 most recent commits.

## Requirements

- **Node.js** `>= 18`
- **Git** installed and available in `PATH`

## Installation (Zero `npm install` needed)

`dist/server.mjs` and `dist/app.html` are pre-bundled, so end-users do not need to run `npm install`.

### Option 1: Using Antigravity CLI

```bash
agy plugin install https://github.com/your-username/antigravity-git-panel
```

### Option 2: Manual clone

Clone this repository into your Antigravity plugins directory:

- **Windows:** `%USERPROFILE%\.gemini\config\plugins\git-panel`
- **macOS / Linux:** `~/.gemini/config/plugins/git-panel`

```bash
git clone https://github.com/your-username/antigravity-git-panel ~/.gemini/config/plugins/git-panel
```

Then open **Git** from the side pane `+` menu or the left sidebar.

## Development

If you modify files under `src/`, rebuild the pre-bundled `dist/` artifacts:

```bash
npm install
npm run build
```
