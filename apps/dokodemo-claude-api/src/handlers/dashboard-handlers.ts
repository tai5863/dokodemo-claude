import path from 'path';
import { spawn } from 'child_process';
import type { HandlerContext } from './types.js';
import type {
  AiInstance,
  AiProvider,
  GlobalDashboardEntry,
  GlobalDashboardGitInfo,
} from '../types/index.js';
import { repositoryIdManager } from '../services/repository-id-manager.js';
import { getBranchSyncStatus, getMainRepoPath } from '../utils/git-utils.js';
import { getGitDiffSummary } from './diff-handlers.js';
import { cleanChildEnv } from '../utils/clean-env.js';

/**
 * 現在チェックアウト中のブランチ名を返す（detached HEAD 等は 'HEAD'）。
 * 取得できない場合は null。
 */
function getCurrentBranch(repoPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const gitProcess = spawn('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: repoPath,
      env: cleanChildEnv(),
    });
    let stdout = '';
    gitProcess.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    gitProcess.on('exit', (code) => {
      resolve(code === 0 ? stdout.trim() : null);
    });
    gitProcess.on('error', () => resolve(null));
  });
}

/**
 * 1 リポジトリ分の git 情報（ブランチ / ahead-behind / diff サマリ）を集める。
 * リポジトリが消えている等で取得できなければ null。
 */
async function getGitInfo(
  repoPath: string
): Promise<GlobalDashboardGitInfo | null> {
  try {
    const branch = await getCurrentBranch(repoPath);
    if (!branch) return null;

    const [sync, diff] = await Promise.all([
      getBranchSyncStatus(repoPath),
      getGitDiffSummary(repoPath),
    ]);

    return {
      branch,
      upstream: sync.upstream,
      ahead: sync.ahead,
      behind: sync.behind,
      changedFiles: diff.files.length,
      additions: diff.totalAdditions,
      deletions: diff.totalDeletions,
    };
  } catch {
    return null;
  }
}

/**
 * グローバルダッシュボード関連のハンドラーを登録
 * AI インスタンスが存在する（＝アクティブな）全リポジトリ / worktree の
 * 状態スナップショットを 1 往復で返す。
 */
export function registerDashboardHandlers(ctx: HandlerContext): void {
  const { socket, processManager } = ctx;

  socket.on('get-global-dashboard', async () => {
    try {
      // repositoryPath ごとにインスタンスをグループ化
      const byRepo = new Map<string, AiInstance[]>();
      for (const instance of processManager.aiSessionManager.getAllInstances()) {
        const list = byRepo.get(instance.repositoryPath) ?? [];
        list.push(instance);
        byRepo.set(instance.repositoryPath, list);
      }

      const providers: AiProvider[] = ['claude', 'codex'];
      const entries: GlobalDashboardEntry[] = await Promise.all(
        Array.from(byRepo.entries()).map(async ([repoPath, instances]) => {
          const rid = repositoryIdManager.getId(repoPath);
          const isWorktree = rid.startsWith('wt:');
          const git = await getGitInfo(repoPath);

          // worktree は「親リポジトリ名 / ブランチ」で表示する
          const name = isWorktree
            ? `${path.basename(getMainRepoPath(repoPath))} / ${git?.branch ?? path.basename(repoPath)}`
            : path.basename(repoPath);

          let promptQueuePending = 0;
          for (const provider of providers) {
            const queue = processManager.promptQueueManager.getQueue(
              repoPath,
              provider
            );
            promptQueuePending += queue.filter(
              (i) => i.status === 'pending'
            ).length;
          }

          return {
            rid,
            repositoryPath: repoPath,
            name,
            isWorktree,
            instances: instances.map((i) => ({
              instanceId: i.instanceId,
              provider: i.provider,
              isPrimary: i.isPrimary,
              displayName: i.displayName,
              status: processManager.getAiExecutionStatus(i.instanceId),
            })),
            promptQueuePending,
            git,
          };
        })
      );

      // 名前順で安定させる（更新のたびにカードが飛び回らないように）
      entries.sort((a, b) => a.name.localeCompare(b.name, 'ja'));

      socket.emit('global-dashboard-snapshot', { entries });
    } catch (error) {
      console.error('グローバルダッシュボードのスナップショット生成に失敗:', error);
      socket.emit('global-dashboard-snapshot', { entries: [] });
    }
  });
}
