/**
 * プロジェクトボード管理マネージャー
 * 「Project = 複数リポジトリ + 外部リソースの束 + AI が生成する状況アップデート」
 * を CRUD し、processes/projects.json に永続化する。
 */

import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type {
  Project,
  ProjectResource,
  ProjectUpdateEntry,
} from '../types/index.js';
import { PersistenceService } from '../services/persistence-service.js';
import { Result, Ok, Err } from '../utils/result.js';
import { ProjectError } from '../utils/errors.js';

const FILE = 'projects.json';

// 状況アップデートの保持件数上限（古いものから捨てる）
const MAX_UPDATES_PER_PROJECT = 30;

export interface ProjectUpdatePatch {
  name?: string;
  overview?: string;
  resources?: ProjectResource[];
  repositoryRids?: string[];
}

export class ProjectManager extends EventEmitter {
  private projects: Map<string, Project> = new Map();
  private counter = 0;

  constructor(private readonly persistenceService: PersistenceService) {
    super();
  }

  async initialize(): Promise<void> {
    const result = await this.persistenceService.load<Project[]>(FILE);
    if (!result.ok) {
      console.error('[ProjectManager] 復元に失敗:', result.error.message);
      return;
    }
    if (result.value === null) return;

    this.projects.clear();
    for (const project of result.value) {
      const normalized: Project = {
        ...project,
        overview: project.overview ?? '',
        resources: project.resources ?? [],
        repositoryRids: project.repositoryRids ?? [],
        updates: project.updates ?? [],
      };
      this.projects.set(normalized.id, normalized);
      const idParts = normalized.id.split('-');
      const idNumber = parseInt(idParts[1] ?? '0', 10);
      if (Number.isFinite(idNumber) && idNumber > this.counter) {
        this.counter = idNumber;
      }
    }
  }

  list(): Project[] {
    // 更新が新しい順（触っているプロジェクトが上に来る）
    return Array.from(this.projects.values()).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
  }

  get(id: string): Project | undefined {
    return this.projects.get(id);
  }

  async create(name: string): Promise<Result<Project, ProjectError>> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      return Err(ProjectError.invalidInput('name is empty'));
    }

    const now = Date.now();
    const project: Project = {
      id: `prj-${++this.counter}-${now}`,
      name: trimmedName,
      overview: '',
      resources: [],
      repositoryRids: [],
      updates: [],
      createdAt: now,
      updatedAt: now,
    };
    this.projects.set(project.id, project);

    const persistResult = await this.persist();
    if (!persistResult.ok) {
      return Err(persistResult.error);
    }
    return Ok(project);
  }

  async update(
    id: string,
    patch: ProjectUpdatePatch
  ): Promise<Result<Project, ProjectError>> {
    const existing = this.projects.get(id);
    if (!existing) {
      return Err(ProjectError.notFound(id));
    }

    const updated: Project = { ...existing };

    if (patch.name !== undefined) {
      const trimmedName = patch.name.trim();
      if (!trimmedName) {
        return Err(ProjectError.invalidInput('name is empty'));
      }
      updated.name = trimmedName;
    }
    if (patch.overview !== undefined) {
      updated.overview = patch.overview;
    }
    if (patch.resources !== undefined) {
      const sanitized: ProjectResource[] = [];
      for (const resource of patch.resources) {
        const url = resource.url?.trim();
        if (!url) {
          return Err(ProjectError.invalidInput('resource url is empty'));
        }
        sanitized.push({
          id: resource.id || `res-${randomUUID()}`,
          label: resource.label?.trim() || url,
          url,
        });
      }
      updated.resources = sanitized;
    }
    if (patch.repositoryRids !== undefined) {
      // 重複を除去して保持
      updated.repositoryRids = Array.from(new Set(patch.repositoryRids));
    }

    updated.updatedAt = Date.now();
    this.projects.set(id, updated);

    const persistResult = await this.persist();
    if (!persistResult.ok) {
      return Err(persistResult.error);
    }
    return Ok(updated);
  }

  async delete(id: string): Promise<Result<void, ProjectError>> {
    if (!this.projects.has(id)) {
      return Err(ProjectError.notFound(id));
    }
    this.projects.delete(id);

    const persistResult = await this.persist();
    if (!persistResult.ok) {
      return Err(persistResult.error);
    }
    return Ok(undefined);
  }

  /**
   * 生成された状況アップデートをタイムラインの先頭に積む
   */
  async addUpdate(
    id: string,
    content: string
  ): Promise<Result<Project, ProjectError>> {
    const existing = this.projects.get(id);
    if (!existing) {
      return Err(ProjectError.notFound(id));
    }
    const trimmed = content.trim();
    if (!trimmed) {
      return Err(ProjectError.invalidInput('update content is empty'));
    }

    const entry: ProjectUpdateEntry = {
      id: `upd-${randomUUID()}`,
      createdAt: Date.now(),
      content: trimmed,
    };
    const updated: Project = {
      ...existing,
      updates: [entry, ...existing.updates].slice(0, MAX_UPDATES_PER_PROJECT),
      updatedAt: Date.now(),
    };
    this.projects.set(id, updated);

    const persistResult = await this.persist();
    if (!persistResult.ok) {
      return Err(persistResult.error);
    }
    return Ok(updated);
  }

  async deleteUpdate(
    id: string,
    updateId: string
  ): Promise<Result<Project, ProjectError>> {
    const existing = this.projects.get(id);
    if (!existing) {
      return Err(ProjectError.notFound(id));
    }
    if (!existing.updates.some((u) => u.id === updateId)) {
      return Err(ProjectError.notFound(updateId));
    }

    const updated: Project = {
      ...existing,
      updates: existing.updates.filter((u) => u.id !== updateId),
      updatedAt: Date.now(),
    };
    this.projects.set(id, updated);

    const persistResult = await this.persist();
    if (!persistResult.ok) {
      return Err(persistResult.error);
    }
    return Ok(updated);
  }

  private async persist(): Promise<Result<void, ProjectError>> {
    // 保存順は作成順で安定させる（list() の表示順とは独立）
    const data = Array.from(this.projects.values()).sort(
      (a, b) => a.createdAt - b.createdAt
    );
    const result = await this.persistenceService.save(FILE, data);
    if (!result.ok) {
      return Err(ProjectError.persistFailed(result.error));
    }
    return Ok(undefined);
  }
}
