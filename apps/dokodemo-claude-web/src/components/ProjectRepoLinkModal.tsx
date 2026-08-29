import { X } from 'lucide-react';
import type { GitRepository } from '../types';
import { repositoryIdMap } from '../utils/repository-id-map';
import { useOverlayClose } from '../hooks/useOverlayClose';
import s from './ProjectRepoLinkModal.module.scss';

interface ProjectRepoLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  repositories: GitRepository[];
  linkedRids: string[];
  onChangeLinkedRids: (rids: string[]) => void;
}

function repoDisplayName(repo: GitRepository): string {
  if (repo.isWorktree && repo.parentRepoName && repo.worktreeBranch) {
    return `${repo.parentRepoName} / ${repo.worktreeBranch}`;
  }
  return repo.name;
}

/**
 * プロジェクトへ紐づけるリポジトリを選ぶモーダル。
 * チェックの変更は即時に保存される（保存ボタンなし）。
 */
function ProjectRepoLinkModal({
  isOpen,
  onClose,
  repositories,
  linkedRids,
  onChangeLinkedRids,
}: ProjectRepoLinkModalProps) {
  const overlayProps = useOverlayClose(onClose);

  if (!isOpen) return null;

  // rid が解決できるリポジトリのみ紐づけ候補にする
  const candidates = repositories
    .map((repo) => ({ repo, rid: repositoryIdMap.getRid(repo.path) }))
    .filter((x): x is { repo: GitRepository; rid: string } => !!x.rid);

  // 紐づけ済みだが一覧に存在しない rid（削除済みリポジトリ等）も解除できるよう表示する
  const knownRids = new Set(candidates.map((c) => c.rid));
  const orphanRids = linkedRids.filter((rid) => !knownRids.has(rid));

  const toggle = (rid: string) => {
    if (linkedRids.includes(rid)) {
      onChangeLinkedRids(linkedRids.filter((r) => r !== rid));
    } else {
      onChangeLinkedRids([...linkedRids, rid]);
    }
  };

  return (
    <div className={s.overlay} {...overlayProps}>
      <div className={s.modal}>
        <header className={s.header}>
          <span className={s.title}>紐づけるリポジトリ</span>
          <span className={s.count}>{linkedRids.length} 件</span>
          <button
            type="button"
            className={s.closeButton}
            onClick={onClose}
            title="閉じる"
          >
            <X size={16} aria-hidden />
          </button>
        </header>

        <ul className={s.list}>
          {candidates.length === 0 && orphanRids.length === 0 && (
            <li className={s.empty}>リポジトリがありません</li>
          )}
          {candidates.map(({ repo, rid }) => (
            <li key={rid} className={s.item}>
              <label className={s.itemLabel}>
                <input
                  type="checkbox"
                  className={s.itemCheck}
                  checked={linkedRids.includes(rid)}
                  onChange={() => toggle(rid)}
                />
                <span className={s.itemName} title={repo.path}>
                  {repoDisplayName(repo)}
                  {repo.isWorktree && <span className={s.wtTag}>worktree</span>}
                </span>
              </label>
            </li>
          ))}
          {orphanRids.map((rid) => (
            <li key={rid} className={s.item}>
              <label className={s.itemLabel}>
                <input
                  type="checkbox"
                  className={s.itemCheck}
                  checked
                  onChange={() => toggle(rid)}
                />
                <span
                  className={`${s.itemName} ${s.orphan}`}
                  title="リポジトリ一覧に見つかりません"
                >
                  {rid}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default ProjectRepoLinkModal;
