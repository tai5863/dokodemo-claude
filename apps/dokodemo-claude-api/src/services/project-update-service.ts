/**
 * プロジェクト状況アップデート生成サービス
 *
 * プロジェクトの overview・リソース・紐づくリポジトリの現在状態を
 * Agent SDK の query() に渡し、「今どうなってるか」レポート（Markdown）を
 * 生成させる。Agent は利用可能なツール（ユーザー環境の MCP を含む）を
 * 横断して情報を集める。
 *
 * 認証は Claude Code CLI のログイン（サブスクリプション）を使う。
 * API キーが環境にあると API 従量課金が優先されてしまうので明示的に除外する
 * （loop-judge-service.ts と同じ作法）。
 */

import { query } from '@anthropic-ai/claude-agent-sdk';
import { cleanChildEnv } from '../utils/clean-env.js';
import type { Project, ProjectRepoStatus } from '../types/index.js';

// 生成中のプロジェクト ID（同一プロジェクトの同時生成を防ぐ）
const generatingProjectIds = new Set<string>();

// 生成の上限時間。MCP 横断の調査があるため長めに取る
const GENERATION_TIMEOUT_MS = 10 * 60 * 1000;

export function isGeneratingProjectUpdate(projectId: string): boolean {
  return generatingProjectIds.has(projectId);
}

export function listGeneratingProjectIds(): string[] {
  return Array.from(generatingProjectIds);
}

function formatRepoStatus(status: ProjectRepoStatus): string {
  if (!status.exists) {
    return `- ${status.name}: パスが見つかりません（${status.path}）`;
  }
  const parts: string[] = [
    `ブランチ: ${status.branch ?? '不明'}`,
    status.upstream
      ? `upstream ${status.upstream} に対して ahead ${status.ahead} / behind ${status.behind}`
      : 'upstream なし',
    `未コミット変更: ${status.diffFileCount} ファイル (+${status.diffAdditions} / -${status.diffDeletions})`,
  ];
  if (status.prInfo) {
    parts.push(
      `現在ブランチの PR: #${status.prInfo.number} 「${status.prInfo.title}」 (${status.prInfo.state}${status.prInfo.isDraft ? ' / draft' : ''}) ${status.prInfo.url}`
    );
  }
  if (status.processStatus) {
    parts.push(
      `dokodemo-claude 上の AI セッション: ${status.processStatus.aiInstancesTotal} 件 (状態: ${status.processStatus.displayAiStatus}, キュー待ち: ${status.processStatus.promptQueuePending})`
    );
  }
  return `- ${status.name} (${status.path})\n  - ${parts.join('\n  - ')}`;
}

function buildPrompt(project: Project, repoStatuses: ProjectRepoStatus[]): string {
  const resourceLines =
    project.resources.length > 0
      ? project.resources.map((r) => `- ${r.label}: ${r.url}`)
      : ['(リソース未登録)'];
  const repoLines =
    repoStatuses.length > 0
      ? repoStatuses.map(formatRepoStatus)
      : ['(リポジトリ未紐づけ)'];
  const previousUpdate = project.updates[0];

  return [
    `あなたはプロジェクト「${project.name}」の状況を定期報告するプロジェクトマネージャです。`,
    '関係する情報源を横断して調査し、「このプロジェクトは今どうなっているか」を 1 本のレポートにまとめてください。',
    '',
    '## プロジェクト概要（人間が書いた overview）',
    project.overview.trim() || '(未記入)',
    '',
    '## 登録済みリソース',
    ...resourceLines,
    '',
    '## 紐づくリポジトリの現在状態（機械収集済みのスナップショット）',
    ...repoLines,
    '',
    ...(previousUpdate
      ? [
          '## 前回のレポート（差分・変化に注目するための参考）',
          '```markdown',
          previousUpdate.content,
          '```',
          '',
        ]
      : []),
    '## 調査の指示',
    '- 利用可能なツール（接続されている MCP ツールを含む）を使い、リソースの URL やリポジトリの実際の状態（コミットログ・PR・issue 等）を可能な範囲で読みに行ってください',
    '- 読み取り専用で行動してください。ファイルの変更・コミット・push・外部サービスへの書き込みは一切禁止です',
    '- アクセスできなかった情報源は無理に推測せず「未確認」と明記してください',
    '- 事実と推測を区別し、根拠（PR 番号・コミット・リンク等）を添えてください',
    '',
    '## 出力形式',
    '最終応答は以下の見出し構成の Markdown レポートのみとし、前置きや後書きは付けないでください。',
    '',
    '## 状況サマリ',
    '（3〜5 行。プロジェクト全体が今どういう状態かを最初に言い切る）',
    '',
    '## 直近の動き',
    '（リポジトリ・PR・リソースから読み取れた最近の進捗を箇条書き）',
    '',
    '## いま止まっている場所（待ち）',
    '（何が・誰/何待ちで・いつから止まっているか。レビュー待ち PR、返信待ち、依存タスク待ちなど。無ければ「なし」と書く）',
    '',
    '## 次のアクション候補',
    '（今すぐ動かせる具体的な次の一手を 2〜4 個）',
  ].join('\n');
}

/**
 * 状況アップデート（Markdown）を生成して返す。失敗時は throw。
 * 同一プロジェクトの生成が既に走っている場合も throw する。
 */
export async function generateProjectUpdate(
  project: Project,
  repoStatuses: ProjectRepoStatus[]
): Promise<string> {
  if (generatingProjectIds.has(project.id)) {
    throw new Error('このプロジェクトの状況アップデートは既に生成中です');
  }
  generatingProjectIds.add(project.id);

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), GENERATION_TIMEOUT_MS);

  try {
    const prompt = buildPrompt(project, repoStatuses);
    // API キー系を除外して、spawn される Claude Code CLI に
    // ログイン認証（サブスクリプション）を使わせる
    const env = cleanChildEnv({
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_AUTH_TOKEN: undefined,
    });

    // cwd は実在する最初の紐づけリポジトリ。無ければサーバーの作業ディレクトリ
    const cwd =
      repoStatuses.find((s) => s.exists)?.path ?? process.cwd();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const options: any = {
      cwd,
      maxTurns: 50,
      // ユーザー環境の設定（グローバル MCP サーバー等）を読み込ませる。
      // これにより Linear / Notion 等、繋がっている MCP がそのまま情報源になる
      settingSources: ['user', 'project', 'local'],
      // MCP ツール名は事前に列挙できないため許可プロンプトを出さない。
      // プロンプト側で読み取り専用を強制している
      permissionMode: 'bypassPermissions',
      env,
      abortController,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const message of query({ prompt, options }) as AsyncIterable<any>) {
      if (message?.type === 'result') {
        if (message.subtype === 'success' && typeof message.result === 'string') {
          return message.result;
        }
        throw new Error(`生成失敗: ${message.subtype || 'unknown'}`);
      }
    }

    throw new Error('生成結果が返りませんでした');
  } catch (error) {
    if (abortController.signal.aborted) {
      throw new Error('生成がタイムアウトしました（10 分）');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    generatingProjectIds.delete(project.id);
  }
}
