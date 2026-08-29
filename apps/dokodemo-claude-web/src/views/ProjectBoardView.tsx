import { useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Check,
  ClipboardList,
  ExternalLink,
  FolderGit2,
  Link2,
  Loader,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ServerToClientEvents,
  ClientToServerEvents,
  GitRepository,
  Project,
  ProjectRepoStatus,
} from '../types';
import { useProjects } from '../hooks';
import EmptyState from '../components/EmptyState';
import MarkdownViewer from '../components/MarkdownViewer';
import ProjectAiStatusBadge from '../components/ProjectAiStatusBadge';
import ProjectRepoLinkModal from '../components/ProjectRepoLinkModal';
import s from './ProjectBoardView.module.scss';

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

interface ProjectBoardViewProps {
  socket: TypedSocket | null;
  isConnected: boolean;
  repositories: GitRepository[];
  onBack: () => void;
  onOpenRepository: (path: string) => void;
}

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * 紐づくリポジトリ 1 件のカード
 */
function RepoStatusCard({
  status,
  onOpen,
}: {
  status: ProjectRepoStatus;
  onOpen: (path: string) => void;
}) {
  return (
    <button
      type="button"
      className={s.repoCard}
      onClick={() => onOpen(status.path)}
      title={status.path}
      disabled={!status.exists}
    >
      <div className={s.repoCardHeader}>
        <FolderGit2 size={14} aria-hidden className={s.repoCardIcon} />
        <span className={s.repoCardName}>{status.name}</span>
        {status.processStatus && (
          <ProjectAiStatusBadge
            displayProvider={status.processStatus.displayProvider}
            displayAiStatus={status.processStatus.displayAiStatus}
            selectedProvider={status.processStatus.selectedProvider}
          />
        )}
      </div>
      {!status.exists ? (
        <div className={s.repoCardMissing}>パスが見つかりません</div>
      ) : (
        <div className={s.repoCardBody}>
          <div className={s.repoCardRow}>
            <span className={s.repoCardBranch}>{status.branch ?? '-'}</span>
            {status.upstream && (
              <span className={s.repoCardSync}>
                ↑{status.ahead} ↓{status.behind}
              </span>
            )}
          </div>
          <div className={s.repoCardRow}>
            <span className={s.repoCardDiff}>
              {status.diffFileCount > 0 ? (
                <>
                  {status.diffFileCount} ファイル変更
                  <span className={s.additions}>
                    {' '}
                    +{status.diffAdditions}
                  </span>
                  <span className={s.deletions}> -{status.diffDeletions}</span>
                </>
              ) : (
                '未コミット変更なし'
              )}
            </span>
          </div>
          {status.prInfo && (
            <div className={s.repoCardRow}>
              <a
                className={s.repoCardPr}
                href={status.prInfo.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={status.prInfo.title}
              >
                PR #{status.prInfo.number} ({status.prInfo.state}
                {status.prInfo.isDraft ? ' / draft' : ''})
              </a>
            </div>
          )}
        </div>
      )}
    </button>
  );
}

/**
 * プロジェクトボード。
 * 「Project = リソースの束 + 紐づくリポジトリの現在状態 + AI が生成する状況アップデート」
 * を 1 画面に集約する、リポジトリ非依存のグローバルビュー。
 */
export function ProjectBoardView({
  socket,
  isConnected,
  repositories,
  onBack,
  onOpenRepository,
}: ProjectBoardViewProps) {
  const {
    projects,
    isLoaded,
    generatingProjectIds,
    generationErrors,
    repoStatuses,
    createProject,
    updateProject,
    deleteProject,
    deleteProjectUpdate,
    generateUpdate,
    refreshRepoStatus,
  } = useProjects(socket);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [showCreateInput, setShowCreateInput] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [editingOverview, setEditingOverview] = useState(false);
  const [overviewDraft, setOverviewDraft] = useState('');
  const [resourceLabel, setResourceLabel] = useState('');
  const [resourceUrl, setResourceUrl] = useState('');
  const [showRepoLinkModal, setShowRepoLinkModal] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selected: Project | undefined = useMemo(
    () => projects.find((p) => p.id === selectedId) ?? undefined,
    [projects, selectedId]
  );

  // 選択中プロジェクトが消えた／未選択なら先頭を選ぶ
  useEffect(() => {
    if (!isLoaded) return;
    if (selectedId && projects.some((p) => p.id === selectedId)) return;
    setSelectedId(projects[0]?.id ?? null);
  }, [isLoaded, projects, selectedId]);

  // 選択が変わったらリポジトリ状態を取得し、編集状態をリセット
  useEffect(() => {
    if (selectedId) refreshRepoStatus(selectedId);
    setEditingName(false);
    setEditingOverview(false);
    setConfirmingDelete(false);
  }, [selectedId, refreshRepoStatus]);

  const isGenerating = !!selected && generatingProjectIds.has(selected.id);
  const generationError = selected
    ? generationErrors.get(selected.id)
    : undefined;
  const selectedRepoStatuses: ProjectRepoStatus[] =
    (selected && repoStatuses.get(selected.id)) || [];

  // 生成完了で updates が変わったらリポジトリ状態も取り直す
  const latestUpdateId = selected?.updates[0]?.id;
  useEffect(() => {
    if (selectedId && latestUpdateId) refreshRepoStatus(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestUpdateId]);

  // 紐づけの変更（追加・解除）でもリポジトリ状態を取り直す
  const linkedRidsKey = selected?.repositoryRids.join(',');
  useEffect(() => {
    if (selectedId && linkedRidsKey) refreshRepoStatus(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedRidsKey]);

  const handleCreate = () => {
    const name = newProjectName.trim();
    if (!name) return;
    createProject(name);
    setNewProjectName('');
    setShowCreateInput(false);
  };

  const handleSaveName = () => {
    if (!selected) return;
    const name = nameDraft.trim();
    if (name && name !== selected.name) {
      updateProject(selected.id, { name });
    }
    setEditingName(false);
  };

  const handleSaveOverview = () => {
    if (!selected) return;
    updateProject(selected.id, { overview: overviewDraft });
    setEditingOverview(false);
  };

  const handleAddResource = () => {
    if (!selected) return;
    const url = resourceUrl.trim();
    if (!url) return;
    updateProject(selected.id, {
      resources: [
        ...selected.resources,
        { id: '', label: resourceLabel.trim(), url },
      ],
    });
    setResourceLabel('');
    setResourceUrl('');
  };

  const handleRemoveResource = (resourceId: string) => {
    if (!selected) return;
    updateProject(selected.id, {
      resources: selected.resources.filter((r) => r.id !== resourceId),
    });
  };

  return (
    <div className={s.root}>
      {/* ヘッダー */}
      <header className={s.header}>
        <button
          type="button"
          className="btn-icon"
          onClick={onBack}
          title="戻る"
        >
          <ArrowLeft size={16} aria-hidden />
        </button>
        <ClipboardList size={16} aria-hidden className={s.headerIcon} />
        <h1 className={s.headerTitle}>プロジェクトボード</h1>
        <div className={s.headerRight}>
          <div
            className={`${s.statusDot} ${
              isConnected ? s.statusConnected : s.statusDisconnected
            }`}
            title={isConnected ? '接続中' : '未接続'}
          />
        </div>
      </header>

      <div className={s.body}>
        {/* プロジェクト一覧サイドバー */}
        <aside className={s.sidebar}>
          <div className={s.sidebarHeader}>
            <span className={s.sidebarTitle}>プロジェクト</span>
            <button
              type="button"
              className="btn-icon-xs"
              onClick={() => setShowCreateInput((v) => !v)}
              title="新規プロジェクト"
            >
              <Plus size={14} aria-hidden />
            </button>
          </div>
          {showCreateInput && (
            <div className={s.createRow}>
              <input
                type="text"
                name="new-project-name"
                className={s.textInput}
                placeholder="プロジェクト名"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreate();
                  if (e.key === 'Escape') setShowCreateInput(false);
                }}
                autoFocus
              />
              <button
                type="button"
                className={s.smallButton}
                onClick={handleCreate}
                disabled={!newProjectName.trim()}
              >
                作成
              </button>
            </div>
          )}
          <ul className={s.projectList}>
            {projects.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  className={`${s.projectItem} ${
                    project.id === selectedId ? s.projectItemActive : ''
                  }`}
                  onClick={() => setSelectedId(project.id)}
                >
                  <span className={s.projectItemName}>{project.name}</span>
                  {generatingProjectIds.has(project.id) && (
                    <Loader
                      size={12}
                      aria-hidden
                      className={s.spinIcon}
                    />
                  )}
                </button>
              </li>
            ))}
            {isLoaded && projects.length === 0 && (
              <li className={s.projectListEmpty}>まだありません</li>
            )}
          </ul>
        </aside>

        {/* ボード本体 */}
        <main className={s.board}>
          {!selected ? (
            <EmptyState
              icon={<ClipboardList size={20} strokeWidth={1.75} />}
              message="プロジェクトがありません"
              hint="左上の + から作成すると、リポジトリ・リソース・AI による状況レポートを 1 箇所に集約できます"
            />
          ) : (
            <div className={s.boardInner}>
              {/* プロジェクト名 + 操作 */}
              <div className={s.boardHeader}>
                {editingName ? (
                  <div className={s.nameEditRow}>
                    <input
                      type="text"
                      name="project-name"
                      className={s.textInput}
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveName();
                        if (e.key === 'Escape') setEditingName(false);
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="btn-icon-xs"
                      onClick={handleSaveName}
                      title="保存"
                    >
                      <Check size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn-icon-xs"
                      onClick={() => setEditingName(false)}
                      title="キャンセル"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </div>
                ) : (
                  <div className={s.nameRow}>
                    <h2 className={s.projectName}>{selected.name}</h2>
                    <button
                      type="button"
                      className="btn-icon-xs"
                      onClick={() => {
                        setNameDraft(selected.name);
                        setEditingName(true);
                      }}
                      title="名前を変更"
                    >
                      <Pencil size={13} aria-hidden />
                    </button>
                  </div>
                )}
                <div className={s.boardHeaderActions}>
                  {confirmingDelete ? (
                    <>
                      <span className={s.confirmText}>削除しますか？</span>
                      <button
                        type="button"
                        className={s.dangerButton}
                        onClick={() => {
                          deleteProject(selected.id);
                          setConfirmingDelete(false);
                        }}
                      >
                        削除する
                      </button>
                      <button
                        type="button"
                        className={s.smallButton}
                        onClick={() => setConfirmingDelete(false)}
                      >
                        キャンセル
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setConfirmingDelete(true)}
                      title="プロジェクトを削除"
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  )}
                </div>
              </div>

              {/* 概要 */}
              <section className={s.section}>
                <div className={s.sectionHeader}>
                  <h3 className={s.sectionTitle}>概要</h3>
                  {!editingOverview && (
                    <button
                      type="button"
                      className="btn-icon-xs"
                      onClick={() => {
                        setOverviewDraft(selected.overview);
                        setEditingOverview(true);
                      }}
                      title="概要を編集"
                    >
                      <Pencil size={13} aria-hidden />
                    </button>
                  )}
                </div>
                {editingOverview ? (
                  <div className={s.overviewEdit}>
                    <textarea
                      name="project-overview"
                      className={s.textarea}
                      rows={8}
                      value={overviewDraft}
                      onChange={(e) => setOverviewDraft(e.target.value)}
                      placeholder="このプロジェクトは何のためのものか（Markdown 可）"
                      autoFocus
                    />
                    <div className={s.editActions}>
                      <button
                        type="button"
                        className={s.primaryButton}
                        onClick={handleSaveOverview}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className={s.smallButton}
                        onClick={() => setEditingOverview(false)}
                      >
                        キャンセル
                      </button>
                    </div>
                  </div>
                ) : selected.overview.trim() ? (
                  <div className={s.overviewBody}>
                    <MarkdownViewer content={selected.overview} />
                  </div>
                ) : (
                  <p className={s.placeholder}>
                    まだ書かれていません。何のためのプロジェクトかを書いておくと、AI
                    の状況レポートの精度が上がります。
                  </p>
                )}
              </section>

              {/* リソース */}
              <section className={s.section}>
                <div className={s.sectionHeader}>
                  <h3 className={s.sectionTitle}>リソース</h3>
                  <span className={s.sectionCount}>
                    {selected.resources.length}
                  </span>
                </div>
                {selected.resources.length > 0 && (
                  <ul className={s.resourceList}>
                    {selected.resources.map((resource) => (
                      <li key={resource.id} className={s.resourceItem}>
                        <a
                          className={s.resourceLink}
                          href={resource.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={resource.url}
                        >
                          <ExternalLink
                            size={12}
                            aria-hidden
                            className={s.resourceIcon}
                          />
                          <span className={s.resourceLabel}>
                            {resource.label}
                          </span>
                        </a>
                        <button
                          type="button"
                          className="btn-icon-xs"
                          onClick={() => handleRemoveResource(resource.id)}
                          title="リソースを削除"
                        >
                          <Trash2 size={13} aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className={s.resourceAddRow}>
                  <input
                    type="text"
                    name="resource-label"
                    className={s.textInput}
                    placeholder="ラベル（任意）"
                    value={resourceLabel}
                    onChange={(e) => setResourceLabel(e.target.value)}
                  />
                  <input
                    type="text"
                    name="resource-url"
                    className={`${s.textInput} ${s.urlInput}`}
                    placeholder="https://…（Notion / Figma / Slack など何でも）"
                    value={resourceUrl}
                    onChange={(e) => setResourceUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddResource();
                    }}
                  />
                  <button
                    type="button"
                    className={s.smallButton}
                    onClick={handleAddResource}
                    disabled={!resourceUrl.trim()}
                  >
                    <Plus size={13} aria-hidden />
                    追加
                  </button>
                </div>
              </section>

              {/* リポジトリ */}
              <section className={s.section}>
                <div className={s.sectionHeader}>
                  <h3 className={s.sectionTitle}>リポジトリ</h3>
                  <span className={s.sectionCount}>
                    {selected.repositoryRids.length}
                  </span>
                  <div className={s.sectionActions}>
                    <button
                      type="button"
                      className="btn-icon-xs"
                      onClick={() => refreshRepoStatus(selected.id)}
                      title="状態を更新"
                    >
                      <RefreshCw size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={s.smallButton}
                      onClick={() => setShowRepoLinkModal(true)}
                    >
                      <Link2 size={13} aria-hidden />
                      紐づけを編集
                    </button>
                  </div>
                </div>
                {selected.repositoryRids.length === 0 ? (
                  <p className={s.placeholder}>
                    リポジトリが紐づいていません。「紐づけを編集」から追加してください。
                  </p>
                ) : (
                  <div className={s.repoGrid}>
                    {selectedRepoStatuses.map((status) => (
                      <RepoStatusCard
                        key={status.rid}
                        status={status}
                        onOpen={onOpenRepository}
                      />
                    ))}
                    {selectedRepoStatuses.length === 0 && (
                      <p className={s.placeholder}>状態を取得中…</p>
                    )}
                  </div>
                )}
              </section>

              {/* 状況アップデート */}
              <section className={s.section}>
                <div className={s.sectionHeader}>
                  <h3 className={s.sectionTitle}>状況アップデート</h3>
                  <span className={s.sectionCount}>
                    {selected.updates.length}
                  </span>
                  <div className={s.sectionActions}>
                    <button
                      type="button"
                      className={s.primaryButton}
                      onClick={() => generateUpdate(selected.id)}
                      disabled={isGenerating || !isConnected}
                      title="AI がリポジトリ・リソース・接続済み MCP を横断して「今どうなってるか」をまとめます"
                    >
                      {isGenerating ? (
                        <>
                          <Loader size={13} aria-hidden className={s.spinIcon} />
                          生成中…（数分かかります）
                        </>
                      ) : (
                        <>
                          <Sparkles size={13} aria-hidden />
                          今どうなってるかをまとめる
                        </>
                      )}
                    </button>
                  </div>
                </div>
                {generationError && (
                  <p className={s.errorText}>生成に失敗: {generationError}</p>
                )}
                {selected.updates.length === 0 && !isGenerating ? (
                  <p className={s.placeholder}>
                    まだレポートがありません。「今どうなってるかをまとめる」を押すと、AI
                    が紐づくリポジトリ・リソース・接続済み MCP
                    を調査して、状況と「いま止まっている場所」をレポートします。
                  </p>
                ) : (
                  <ul className={s.updateList}>
                    {selected.updates.map((update) => (
                      <li key={update.id} className={s.updateItem}>
                        <div className={s.updateHeader}>
                          <span className={s.updateDate}>
                            {formatDateTime(update.createdAt)}
                          </span>
                          <button
                            type="button"
                            className="btn-icon-xs"
                            onClick={() =>
                              deleteProjectUpdate(selected.id, update.id)
                            }
                            title="このレポートを削除"
                          >
                            <Trash2 size={13} aria-hidden />
                          </button>
                        </div>
                        <div className={s.updateBody}>
                          <MarkdownViewer
                            content={update.content}
                            stopLinkPropagation
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </main>
      </div>

      {selected && (
        <ProjectRepoLinkModal
          isOpen={showRepoLinkModal}
          onClose={() => setShowRepoLinkModal(false)}
          repositories={repositories}
          linkedRids={selected.repositoryRids}
          onChangeLinkedRids={(rids) =>
            updateProject(selected.id, { repositoryRids: rids })
          }
        />
      )}
    </div>
  );
}

export default ProjectBoardView;
