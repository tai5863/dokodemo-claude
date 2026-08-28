import type { ReactElement } from 'react';
import {
  Check,
  Loader,
  CircleAlert,
  ShieldAlert,
  GitBranch,
  ArrowUp,
  ArrowDown,
  ListTodo,
  Circle,
} from 'lucide-react';
import type {
  AiExecutionStatus,
  GlobalDashboardEntry,
} from '../types';
import { getProviderShortName } from '../utils/ai-provider-info';
import s from './GlobalDashboardCard.module.scss';

interface GlobalDashboardCardProps {
  entry: GlobalDashboardEntry;
  onOpen: (repositoryPath: string) => void;
}

const STATUS_LABELS: Record<AiExecutionStatus, string> = {
  idle: '待機中',
  running: '実行中',
  'waiting-permission': '許可待ち',
  'waiting-input': '入力待ち',
  completed: '完了',
};

// 複数インスタンスをリポジトリ単位のバッジに集約するときの優先順位
const STATUS_PRIORITY: AiExecutionStatus[] = [
  'waiting-permission',
  'waiting-input',
  'running',
  'completed',
  'idle',
];

function aggregateStatus(entry: GlobalDashboardEntry): AiExecutionStatus {
  const statuses = new Set(entry.instances.map((i) => i.status));
  for (const status of STATUS_PRIORITY) {
    if (statuses.has(status)) return status;
  }
  return 'idle';
}

function statusClassName(status: AiExecutionStatus): string {
  switch (status) {
    case 'running':
      return s.statusRunning;
    case 'waiting-permission':
    case 'waiting-input':
      return s.statusWaiting;
    case 'completed':
      return s.statusDone;
    default:
      return s.statusIdle;
  }
}

function StatusIcon({
  status,
  size,
}: {
  status: AiExecutionStatus;
  size: number;
}): ReactElement {
  switch (status) {
    case 'running':
      return <Loader size={size} className={s.spinIcon} aria-hidden />;
    case 'waiting-permission':
      return <ShieldAlert size={size} aria-hidden />;
    case 'waiting-input':
      return <CircleAlert size={size} aria-hidden />;
    case 'completed':
      return <Check size={size} aria-hidden />;
    default:
      return <Circle size={size} aria-hidden />;
  }
}

export default function GlobalDashboardCard({
  entry,
  onOpen,
}: GlobalDashboardCardProps): ReactElement {
  const status = aggregateStatus(entry);
  const { git } = entry;

  return (
    <button
      type="button"
      className={s.card}
      onClick={() => onOpen(entry.repositoryPath)}
      title={`${entry.name} を開く`}
    >
      <div className={s.header}>
        <span className={s.name}>{entry.name}</span>
        {entry.isWorktree && <span className={s.worktreeTag}>worktree</span>}
        <span className={`${s.statusBadge} ${statusClassName(status)}`}>
          <StatusIcon status={status} size={13} />
          {STATUS_LABELS[status]}
        </span>
      </div>

      <ul className={s.instances}>
        {entry.instances.map((instance) => (
          <li key={instance.instanceId} className={s.instanceRow}>
            <span
              className={`${s.instanceStatus} ${statusClassName(instance.status)}`}
              title={STATUS_LABELS[instance.status]}
            >
              <StatusIcon status={instance.status} size={12} />
            </span>
            <span className={s.instanceName}>
              {instance.displayName ||
                (instance.isPrimary
                  ? getProviderShortName(instance.provider)
                  : `${getProviderShortName(instance.provider)} (サブ)`)}
            </span>
            <span className={s.instanceStatusLabel}>
              {STATUS_LABELS[instance.status]}
            </span>
          </li>
        ))}
      </ul>

      <div className={s.footer}>
        {git ? (
          <>
            <span className={s.gitItem} title={`ブランチ: ${git.branch}`}>
              <GitBranch size={12} aria-hidden />
              <span className={s.branchName}>{git.branch}</span>
            </span>
            {git.upstream && (git.ahead > 0 || git.behind > 0) && (
              <span
                className={s.gitItem}
                title={`${git.upstream} より ${git.ahead} 先行 / ${git.behind} 遅れ`}
              >
                {git.ahead > 0 && (
                  <span className={s.ahead}>
                    <ArrowUp size={12} aria-hidden />
                    {git.ahead}
                  </span>
                )}
                {git.behind > 0 && (
                  <span className={s.behind}>
                    <ArrowDown size={12} aria-hidden />
                    {git.behind}
                  </span>
                )}
              </span>
            )}
            {git.changedFiles > 0 && (
              <span
                className={s.gitItem}
                title={`変更 ${git.changedFiles} ファイル`}
              >
                <span className={s.changedFiles}>
                  {git.changedFiles} files
                </span>
                <span className={s.additions}>+{git.additions}</span>
                <span className={s.deletions}>-{git.deletions}</span>
              </span>
            )}
          </>
        ) : (
          <span className={s.gitUnavailable}>git 情報を取得できません</span>
        )}
        {entry.promptQueuePending > 0 && (
          <span
            className={s.queueBadge}
            title={`キュー残り ${entry.promptQueuePending} 件`}
          >
            <ListTodo size={12} aria-hidden />
            {entry.promptQueuePending}
          </span>
        )}
      </div>
    </button>
  );
}
