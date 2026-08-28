import { useState, useEffect, useCallback, useRef } from 'react';
import { Socket } from 'socket.io-client';
import type {
  GlobalDashboardEntry,
  ServerToClientEvents,
  ClientToServerEvents,
} from '../types';

// 状態変化シグナル受信からスナップショット再要求までのデバウンス
const REFRESH_DEBOUNCE_MS = 300;
// git 情報（diff / ahead-behind）はイベントが飛ばないため定期再取得する
const POLL_INTERVAL_MS = 10000;

export interface UseGlobalDashboardReturn {
  entries: GlobalDashboardEntry[];
  isLoaded: boolean;
  refresh: () => void;
}

/**
 * グローバルダッシュボード用: アクティブな AI セッションを持つ全リポジトリの
 * 状態スナップショットを購読する。
 *
 * スナップショット自体は 1 往復のリクエスト/レスポンスで取得し、
 * 「何かが変わった」ことを示す既存の broadcast イベント
 * （repos-process-status / ai-instance-*）をシグナルにして再要求する。
 */
export function useGlobalDashboard(
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null,
  active: boolean
): UseGlobalDashboardReturn {
  const [entries, setEntries] = useState<GlobalDashboardEntry[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const refresh = useCallback(() => {
    socket?.emit('get-global-dashboard');
  }, [socket]);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!socket || !active) return;

    const handleSnapshot = (data: { entries: GlobalDashboardEntry[] }) => {
      setEntries(data.entries);
      setIsLoaded(true);
    };

    const requestDebounced = () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        socket.emit('get-global-dashboard');
      }, REFRESH_DEBOUNCE_MS);
    };

    socket.on('global-dashboard-snapshot', handleSnapshot);
    // 状態変化のシグナル（ペイロードは使わず再要求のトリガーにだけ使う）
    socket.on('repos-process-status', requestDebounced);
    socket.on('ai-instance-created', requestDebounced);
    socket.on('ai-instance-updated', requestDebounced);

    socket.emit('get-global-dashboard');
    const pollTimer = setInterval(() => {
      socket.emit('get-global-dashboard');
    }, POLL_INTERVAL_MS);

    return () => {
      socket.off('global-dashboard-snapshot', handleSnapshot);
      socket.off('repos-process-status', requestDebounced);
      socket.off('ai-instance-created', requestDebounced);
      socket.off('ai-instance-updated', requestDebounced);
      clearInterval(pollTimer);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [socket, active]);

  return { entries, isLoaded, refresh };
}
