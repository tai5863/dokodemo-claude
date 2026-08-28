/**
 * プロジェクトボード関連ハンドラ
 *
 * プロジェクト（複数リポジトリ + リソースの束 + AI 状況アップデート）の CRUD と、
 * 紐づくリポジトリの状態集約、状況アップデート生成を担う。
 * 一覧は全クライアントへ io.emit でブロードキャストし、操作結果は要求元へ返す。
 */

import { promises as fs } from 'fs';
import type { HandlerContext } from './types.js';
import type {
  Project,
  ProjectRepoStatus,
  GitWorktreePrInfo,
} from '../types/index.js';
import { ProcessManager } from '../process-manager.js';
import { repositoryIdManager } from '../services/repository-id-manager.js';
import {
  getCurrentBranch,
  getBranchSyncStatus,
} from '../utils/git-utils.js';
import { getGitDiffSummary } from './diff-handlers.js';
import { getWorktreePrsByBranch } from '../utils/gh-utils.js';
import {
  generateProjectUpdate,
  isGeneratingProjectUpdate,
  listGeneratingProjectIds,
} from '../services/project-update-service.js';

/**
 * rid から表示名を導出（worktree は "親リポジトリ/ブランチ" 相当の相対パスになる）
 */
function repoNameFromRid(rid: string): string {
  return rid.startsWith('wt:') ? rid.slice(3) : rid;
}

/**
 * 紐づくリポジトリ 1 件の現在状態を集める。
 * 個々の取得失敗はそのフィールドを欠損させるだけで、全体は失敗させない。
 */
async function buildRepoStatus(
  rid: string,
  processManager: ProcessManager
): Promise<ProjectRepoStatus> {
  const repoPath = repositoryIdManager.getPath(rid);
  const status: ProjectRepoStatus = {
    rid,
    name: repoNameFromRid(rid),
    path: repoPath,
    exists: false,
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    diffFileCount: 0,
    diffAdditions: 0,
    diffDeletions: 0,
  };

  try {
    await fs.access(repoPath);
    status.exists = true;
  } catch {
    return status;
  }

  const [branch, sync, diff, prMap] = await Promise.all([
    getCurrentBranch(repoPath).catch(() => null),
    getBranchSyncStatus(repoPath).catch(() => null),
    getGitDiffSummary(repoPath).catch(() => null),
    getWorktreePrsByBranch(repoPath).catch(
      () => new Map<string, GitWorktreePrInfo>()
    ),
  ]);

  status.branch = branch;
  if (sync) {
    status.upstream = sync.upstream;
    status.ahead = sync.ahead;
    status.behind = sync.behind;
  }
  if (diff) {
    status.diffFileCount = diff.files.length;
    status.diffAdditions = diff.totalAdditions;
    status.diffDeletions = diff.totalDeletions;
  }
  if (branch) {
    const pr = prMap.get(branch);
    if (pr) status.prInfo = pr;
  }
  status.processStatus = processManager.getRepositoryProcessStatus(
    repoPath,
    rid
  );

  return status;
}

async function buildProjectRepoStatuses(
  project: Project,
  processManager: ProcessManager
): Promise<ProjectRepoStatus[]> {
  return Promise.all(
    project.repositoryRids.map((rid) => buildRepoStatus(rid, processManager))
  );
}

export function registerProjectHandlers(ctx: HandlerContext): void {
  const { socket, io, processManager } = ctx;
  const mgr = processManager.projectManager;

  const listPayload = (): {
    projects: Project[];
    generatingProjectIds: string[];
  } => ({
    projects: mgr.list(),
    generatingProjectIds: listGeneratingProjectIds(),
  });

  socket.on('list-projects', () => {
    socket.emit('projects-list', listPayload());
  });

  socket.on('create-project', async (data) => {
    const result = await mgr.create(data.name);
    if (result.ok) {
      io.emit('projects-list', listPayload());
      socket.emit('project-saved', {
        success: true,
        message: `プロジェクト「${result.value.name}」を作成しました`,
        project: result.value,
      });
    } else {
      socket.emit('project-saved', {
        success: false,
        message: result.error.message,
      });
    }
  });

  socket.on('update-project', async (data) => {
    const result = await mgr.update(data.projectId, {
      name: data.name,
      overview: data.overview,
      resources: data.resources,
      repositoryRids: data.repositoryRids,
    });
    if (result.ok) {
      io.emit('projects-list', listPayload());
      socket.emit('project-saved', {
        success: true,
        message: `プロジェクト「${result.value.name}」を更新しました`,
        project: result.value,
      });
    } else {
      socket.emit('project-saved', {
        success: false,
        message: result.error.message,
      });
    }
  });

  socket.on('delete-project', async (data) => {
    const result = await mgr.delete(data.projectId);
    if (result.ok) {
      io.emit('projects-list', listPayload());
      socket.emit('project-deleted', {
        success: true,
        message: 'プロジェクトを削除しました',
        projectId: data.projectId,
      });
    } else {
      socket.emit('project-deleted', {
        success: false,
        message: result.error.message,
        projectId: data.projectId,
      });
    }
  });

  socket.on('delete-project-update', async (data) => {
    const result = await mgr.deleteUpdate(data.projectId, data.updateId);
    if (result.ok) {
      io.emit('projects-list', listPayload());
      socket.emit('project-saved', {
        success: true,
        message: '状況アップデートを削除しました',
        project: result.value,
      });
    } else {
      socket.emit('project-saved', {
        success: false,
        message: result.error.message,
      });
    }
  });

  socket.on('get-project-repo-status', async (data) => {
    const project = mgr.get(data.projectId);
    if (!project) return;
    const repos = await buildProjectRepoStatuses(project, processManager);
    socket.emit('project-repo-status', { projectId: data.projectId, repos });
  });

  socket.on('generate-project-update', async (data) => {
    const project = mgr.get(data.projectId);
    if (!project) {
      socket.emit('project-update-generation', {
        projectId: data.projectId,
        status: 'error',
        message: 'プロジェクトが見つかりません',
      });
      return;
    }
    if (isGeneratingProjectUpdate(project.id)) {
      socket.emit('project-update-generation', {
        projectId: project.id,
        status: 'error',
        message: '既に生成中です',
      });
      return;
    }

    // 生成は数分かかるため、開始と完了を全クライアントへブロードキャストする
    io.emit('project-update-generation', {
      projectId: project.id,
      status: 'started',
    });
    try {
      const repoStatuses = await buildProjectRepoStatuses(
        project,
        processManager
      );
      const content = await generateProjectUpdate(project, repoStatuses);
      const result = await mgr.addUpdate(project.id, content);
      if (!result.ok) {
        io.emit('project-update-generation', {
          projectId: project.id,
          status: 'error',
          message: result.error.message,
        });
        return;
      }
      io.emit('projects-list', listPayload());
      io.emit('project-update-generation', {
        projectId: project.id,
        status: 'completed',
      });
    } catch (error) {
      console.error('[project-handlers] 状況アップデート生成に失敗:', error);
      io.emit('project-update-generation', {
        projectId: project.id,
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
