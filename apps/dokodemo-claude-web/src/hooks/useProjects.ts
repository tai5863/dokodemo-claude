import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type {
  ServerToClientEvents,
  ClientToServerEvents,
  Project,
  ProjectResource,
  ProjectRepoStatus,
} from '../types';

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface ProjectPatch {
  name?: string;
  overview?: string;
  resources?: ProjectResource[];
  repositoryRids?: string[];
}

export interface UseProjectsReturn {
  projects: Project[];
  isLoaded: boolean;
  // 状況アップデート生成中のプロジェクト ID
  generatingProjectIds: Set<string>;
  // 直近の生成エラー（projectId -> メッセージ）
  generationErrors: Map<string, string>;
  // projectId -> 紐づくリポジトリの状態
  repoStatuses: Map<string, ProjectRepoStatus[]>;
  createProject: (name: string) => void;
  updateProject: (projectId: string, patch: ProjectPatch) => void;
  deleteProject: (projectId: string) => void;
  deleteProjectUpdate: (projectId: string, updateId: string) => void;
  generateUpdate: (projectId: string) => void;
  refreshRepoStatus: (projectId: string) => void;
}

/**
 * プロジェクトボードの状態管理フック。
 * 一覧はサーバーから projects-list でブロードキャストされるものを購読する。
 */
export function useProjects(socket: TypedSocket | null): UseProjectsReturn {
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [generatingProjectIds, setGeneratingProjectIds] = useState<Set<string>>(
    new Set()
  );
  const [generationErrors, setGenerationErrors] = useState<Map<string, string>>(
    new Map()
  );
  const [repoStatuses, setRepoStatuses] = useState<
    Map<string, ProjectRepoStatus[]>
  >(new Map());

  useEffect(() => {
    if (!socket) return;

    const requestList = () => {
      socket.emit('list-projects');
    };

    const handleProjectsList = (data: {
      projects: Project[];
      generatingProjectIds: string[];
    }) => {
      setProjects(data.projects);
      setGeneratingProjectIds(new Set(data.generatingProjectIds));
      setIsLoaded(true);
    };

    const handleGeneration = (data: {
      projectId: string;
      status: 'started' | 'completed' | 'error';
      message?: string;
    }) => {
      setGeneratingProjectIds((prev) => {
        const next = new Set(prev);
        if (data.status === 'started') {
          next.add(data.projectId);
        } else {
          next.delete(data.projectId);
        }
        return next;
      });
      setGenerationErrors((prev) => {
        const next = new Map(prev);
        if (data.status === 'error' && data.message) {
          next.set(data.projectId, data.message);
        } else {
          next.delete(data.projectId);
        }
        return next;
      });
    };

    const handleRepoStatus = (data: {
      projectId: string;
      repos: ProjectRepoStatus[];
    }) => {
      setRepoStatuses((prev) => {
        const next = new Map(prev);
        next.set(data.projectId, data.repos);
        return next;
      });
    };

    socket.on('projects-list', handleProjectsList);
    socket.on('project-update-generation', handleGeneration);
    socket.on('project-repo-status', handleRepoStatus);
    // 再接続時にも一覧を取り直す
    socket.on('connect', requestList);

    requestList();

    return () => {
      socket.off('projects-list', handleProjectsList);
      socket.off('project-update-generation', handleGeneration);
      socket.off('project-repo-status', handleRepoStatus);
      socket.off('connect', requestList);
    };
  }, [socket]);

  const createProject = useCallback(
    (name: string) => {
      socket?.emit('create-project', { name });
    },
    [socket]
  );

  const updateProject = useCallback(
    (projectId: string, patch: ProjectPatch) => {
      socket?.emit('update-project', { projectId, ...patch });
    },
    [socket]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      socket?.emit('delete-project', { projectId });
    },
    [socket]
  );

  const deleteProjectUpdate = useCallback(
    (projectId: string, updateId: string) => {
      socket?.emit('delete-project-update', { projectId, updateId });
    },
    [socket]
  );

  const generateUpdate = useCallback(
    (projectId: string) => {
      socket?.emit('generate-project-update', { projectId });
    },
    [socket]
  );

  const refreshRepoStatus = useCallback(
    (projectId: string) => {
      socket?.emit('get-project-repo-status', { projectId });
    },
    [socket]
  );

  return {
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
  };
}
