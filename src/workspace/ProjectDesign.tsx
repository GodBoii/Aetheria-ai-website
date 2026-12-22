import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { errorText, useServiceData } from '../account/services/service-data';
import { saveCloudFile, type Source } from '../coder/coder-model';
import { copyDeployment, loadDesign, type DesignSite } from './design-site';
import DesignPreview from './DesignPreview';
import './design-preview.css';

interface Props {
  userId: string;
  source: Source;
  request: ApiRequest;
  invalidate?: () => void;
  onClose: () => void;
  onCopied: (id: string) => void;
  onSubmit: (prompt: string) => void;
}

export default function ProjectDesign(props: Props) {
  const { source, request, onClose } = props;
  const [device, setDevice] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState<{ path: string; fragment?: string }>();
  const load = useCallback((signal: AbortSignal) => loadDesign(source, request, signal, page), [source, request, page]);
  const { state, refresh } = useServiceData(load);
  function reload() { props.invalidate?.(); refresh(); }
  if (state.kind === 'ready') return <Canvas key={state.value.token} {...props} device={device} setDevice={setDevice} site={state.value} refresh={reload} navigate={(path, fragment) => setPage({ path, fragment })} />;
  return <Loading error={state.kind === 'error' ? state.message : undefined} retry={reload} close={onClose} />;
}

function Loading({ error, retry, close }: { error?: string; retry: () => void; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="react-design design-loading" aria-label="Opening Design"
    onCancel={event => { event.stopPropagation(); close(); }}>
    <strong>Design</strong>
    <p role={error ? 'alert' : 'status'}>{error ?? 'Loading website and assets…'}</p>
    {error && <button onClick={retry}>Try again</button>}<button onClick={close}>Close</button>
  </dialog>;
}

function Canvas({ device, setDevice, userId, source, request, site, refresh, navigate, onClose, onSubmit, onCopied }: Props & {
  device: { width: number; height: number };
  setDevice: (device: { width: number; height: number }) => void;
  site: DesignSite; refresh: () => void; navigate: (path: string, fragment?: string) => void;
}) {
  const revision = useRef(site.revision);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const controller = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => controller.current?.abort(), []);
  async function save(html: string) {
    if (controller.current) return;
    const task = new AbortController();
    controller.current = task;
    setBusy(true);
    setNotice(undefined);
    try {
      if (source.kind === 'deployment') {
        const id = await copyDeployment(site, source, html, request, task.signal);
        if (!task.signal.aborted) onCopied(id);
        return true;
      }
      if (!revision.current) return;
      const result = await saveCloudFile(request, source.conversationId, site.path, html, revision.current, task.signal);
      revision.current = result.revision;
      setNotice({ message: result.warning ?? 'File saved.' });
      return true;
    } catch (error) {
      if (!task.signal.aborted) setNotice({ message: errorText(error), error: true });
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  return <DesignPreview device={device} setDevice={setDevice} site={site}
    sessionKey={JSON.stringify([userId, source.kind, source.kind === 'cloud' ? source.conversationId : source.project.deployment_id, site.path])} refresh={refresh} navigate={navigate} onClose={onClose} onSubmit={onSubmit}
    copy={source.kind === 'deployment'} onSave={source.kind === 'deployment' || revision.current ? save : undefined}
    busy={busy} notice={notice} />;
}
