import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

export interface FileEntry {
  path: string;
  status: string;
  group: 'staged' | 'unstaged' | 'conflicted';
  untracked?: boolean;
}

export interface BranchInfo {
  name: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  oid: string;
}

export interface GitSnapshot {
  repoPath: string;
  repoName: string;
  branch: BranchInfo;
  staged: FileEntry[];
  changes: FileEntry[];
  branches: { name: string; current: boolean }[];
  commits: { hash: string; subject: string; author: string; relativeTime: string }[];
}

export interface ProjectEntry {
  id: string;
  name: string;
  repoPath: string;
}

export interface InitialPayload {
  needsRepo?: boolean;
  recentRepos?: string[];
  projects?: ProjectEntry[];
  cwd?: string;
  snapshot?: GitSnapshot;
  error?: string;
}

const ToggleAuxPaneResult = z.object({ isError: z.boolean().optional() }).passthrough();

export class GitPanelClient {
  private app: App;

  constructor() {
    this.app = new App({ name: 'Git Source Control', version: '1.0.0' }, {});
  }

  async connect(
    onInitialResult: (payload: InitialPayload) => void,
    onLoading: (loading: boolean) => void,
  ) {
    this.app.ontoolinput = () => {
      onLoading(true);
    };

    this.app.ontoolresult = (result: any) => {
      onLoading(false);
      const data = (result?.structuredContent || {}) as InitialPayload;
      if (result?.isError && !data.error) {
        data.error = result?.content?.[0]?.text || 'Tool execution failed';
      }
      onInitialResult(data);
    };

    this.app.onhostcontextchanged = (ctx: any) => {
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    await this.app.connect();
    const ctx = this.app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  }

  async callTool<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
    const res: any = await this.app.callServerTool({ name, arguments: args });
    if (res?.isError) {
      const msg = res?.structuredContent?.error || res?.content?.[0]?.text || `${name} failed`;
      throw new Error(msg);
    }
    return (res?.structuredContent ?? {}) as T;
  }

  async openFileInPane(absPath: string): Promise<void> {
    const uri = `file:///${absPath.replace(/\\/g, '/').replace(/^\/+/, '')}`;
    try {
      await this.app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri },
        },
        ToggleAuxPaneResult,
      );
    } catch {
      // Ignore if host surface does not support fileView (e.g. global view)
    }
  }
}
