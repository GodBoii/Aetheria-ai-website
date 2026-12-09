import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { readSavedCreationVideos, type ReviewVideo } from './creation-data';

export function useMobileCreationVideos(request: ApiRequest, id: string, enabled: boolean, running: boolean) {
  const [videos, setVideos] = useState<ReviewVideo[]>([]);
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
        if (!signal.aborted && !(isRecord(error) && error.status === 404)) setUnavailable(true);
      });
    return () => controller.abort();
  }, [enabled, request, id, running, retry]);
  return { videos, unavailable, retry: () => setRetry(value => value + 1) };
}
