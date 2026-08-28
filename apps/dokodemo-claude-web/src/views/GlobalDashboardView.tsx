import type { ReactElement } from 'react';
import { ArrowLeft, RefreshCw, Radar } from 'lucide-react';
import type { GlobalDashboardEntry } from '../types';
import GlobalDashboardCard from '../components/GlobalDashboardCard';
import s from './GlobalDashboardView.module.scss';

interface GlobalDashboardViewProps {
  entries: GlobalDashboardEntry[];
  isLoaded: boolean;
  isConnected: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onOpenRepository: (repositoryPath: string) => void;
}

/**
 * グローバルダッシュボード: アクティブな AI セッションを持つ全リポジトリ /
 * worktree を横断して 1 画面に並べるリアルタイムビュー。
 * 閲覧＋カードクリックでその作業画面へジャンプする。
 */
export function GlobalDashboardView({
  entries,
  isLoaded,
  isConnected,
  onRefresh,
  onBack,
  onOpenRepository,
}: GlobalDashboardViewProps): ReactElement {
  return (
    <div className={s.root}>
      <header className={s.header}>
        <button
          onClick={onBack}
          className="btn-icon"
          title="戻る"
          aria-label="戻る"
        >
          <ArrowLeft className={s.headerIcon} />
        </button>
        <h1 className={s.headerTitle}>
          <Radar className={s.titleIcon} aria-hidden />
          ダッシュボード
        </h1>
        <span className={s.headerCount}>
          {isLoaded ? `${entries.length} 件のアクティブセッション` : '読込中…'}
        </span>
        {!isConnected && <span className={s.disconnected}>切断中</span>}
        <button
          onClick={onRefresh}
          className="btn-icon"
          title="更新"
          aria-label="更新"
        >
          <RefreshCw className={s.headerIcon} />
        </button>
      </header>

      <div className={s.body}>
        {isLoaded && entries.length === 0 ? (
          <div className={s.empty}>
            <p className={s.emptyTitle}>アクティブなセッションはありません</p>
            <p className={s.emptyDescription}>
              リポジトリを開いて AI セッションを起動すると、ここに状態が表示されます
            </p>
          </div>
        ) : (
          <div className={s.grid}>
            {entries.map((entry) => (
              <GlobalDashboardCard
                key={entry.rid}
                entry={entry}
                onOpen={onOpenRepository}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
