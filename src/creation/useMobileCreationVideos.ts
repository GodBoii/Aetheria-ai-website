import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { readSavedCreationVideos, type ReviewVideo } from './creation-data';

export function useCreationVideos(request: ApiRequest, id: string, enabled: boolean, revision: number) {
  const [videos, setVideos] = useState<ReviewVideo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    setUnavailable(false);
    void request(`/api/sessions/${encodeURIComponent(id)}/content`, { signal })
      .then(readSavedCreationVideos)
      .then(result => { if (!signal.aborted) setVideos(result); })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (isRecord(error) && [401, 403, 404].includes(Number(error.status))) setVideos([]);
        if (!(isRecord(error) && error.status === 404)) setUnavailable(true);
      }).finally(() => { if (!signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, [enabled, request, id, revision, retry]);
  useEffect(() => {
    if (!enabled) return;
    function refresh() { if (!document.hidden) setRetry(value => value + 1); }
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [enabled]);
  return { videos, loading: enabled && !loaded, unavailable, retry: () => setRetry(value => value + 1) };
}
