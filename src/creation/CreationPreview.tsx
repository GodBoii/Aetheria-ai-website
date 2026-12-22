import { VideoEditButton } from './VideoEditButton';
import { useEffect, useId, useRef, useState, type CSSProperties, type ComponentProps, type PointerEvent } from 'react';
import type { ApiRequest } from '../account-api';
import { HomeIcon } from '../home/HomeIcon';
import { videoDownloadUrl, type ReviewVideo, type VideoNote } from './creation-data';
import { DesktopCreationPanel } from './DesktopCreationPanel';

type Point = [number, number];

function VideoReview({ video, note, onDraft, request, conversationId, active, canStage, onStage, desktop }: {
  video: ReviewVideo;
  onDraft: (id?: string) => void;
  note?: VideoNote;
  request: ApiRequest;
  conversationId: string;
  active: boolean;
  canStage: boolean;
  onStage: (note: VideoNote) => void;
  desktop: boolean;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const gesture = useRef<{ id: number; points: Point[] }>(null);
  const [source, setSource] = useState(video.src);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const resumeTime = useRef(note?.seconds ?? 0);
  const [dimensions, setDimensions] = useState<{ ratio: number; duration: number }>();
  const [time, setTime] = useState(0);
  const [stamp, setStamp] = useState(note?.seconds);
  const [drawing, setDrawing] = useState(false);
  const [strokes, setStrokes] = useState<Point[][]>(note?.strokes ?? []);
  const [inProgress, setInProgress] = useState<Point[]>([]);
  const [comment, setComment] = useState(note?.comment ?? '');
  useEffect(() => {
    onDraft(comment || strokes.length ? video.id : undefined);
  }, [comment, strokes, video.id, onDraft]);
  const [staged, setStaged] = useState(false);

  useEffect(() => {
    if (video.file) {
      const url = URL.createObjectURL(video.file);
      setError('');
      setSource(url);
      return () => URL.revokeObjectURL(url);
    }
    if (video.src && reload === 0) {
      setError('');
      setSource(video.src);
      return;
    }
    const controller = new AbortController();
    void request(`/api/sessions/${encodeURIComponent(conversationId)}/content`, { signal: controller.signal })
      .then(payload => videoDownloadUrl(payload, video.id)).then(url => {
        if (!controller.signal.aborted) setSource(url);
      }).catch(() => {
        if (!controller.signal.aborted) setError('The video could not be opened.');
      });
    return () => controller.abort();
  }, [conversationId, video.file, video.id, video.src, reload, request]);

  useEffect(() => { if (!active) player.current?.pause(); }, [active]);

  function point(event: PointerEvent<SVGSVGElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const bound = (position: number) => Math.round(10000 * Math.max(0, Math.min(1, position))) / 10000;
    return [bound((event.clientX - rect.left) / rect.width), bound((event.clientY - rect.top) / rect.height)];
  }

  function startStroke(event: PointerEvent<SVGSVGElement>) {
    if (!drawing || !player.current || event.button !== 0 || gesture.current) return;
    const currentTime = player.current.currentTime;
    const sameFrame = stamp !== undefined && Math.abs(currentTime - stamp) < .02;
    if (sameFrame && strokes.length >= 10) return;
    if (!sameFrame) setStrokes([]);
    setStamp(currentTime);
    const points = [point(event)];
    gesture.current = { id: event.pointerId, points };
    setInProgress(points);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function extendStroke(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId || current.points.length >= 100) return;
    current.points = [...current.points, point(event)];
    setInProgress(current.points);
  }

  function finishStroke(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (current?.id !== event.pointerId) return;
    gesture.current = null;
    if (current.points.length > 1) setStrokes(previous => [...previous, current.points]);
    setInProgress([]);
  }

  const atStamp = stamp !== undefined && Math.abs(time - stamp) < .02;
  const seek = dimensions && <input type="range" aria-label={desktop ? 'Seek video' : 'Review timestamp'}
    style={{ '--played': `${100 * time / dimensions.duration}%` } as CSSProperties}
    min={0} max={dimensions.duration} step=".001" value={time}
    onChange={event => {
      if (!player.current) return;
      player.current.pause();
      player.current.currentTime = event.currentTarget.valueAsNumber;
      setTime(player.current.currentTime);
    }} />;
  return <div className="creation-review">
    {source && <VideoEditButton request={request} back={video.readOnly ? 'Preview' : 'AI review'}
      onOpen={() => player.current?.pause()} source={video.file
        ? { kind: 'local', conversationId, id: video.id, name: video.title, file: video.file }
        : { kind: 'upload', id: video.id, name: video.title, url: source, conversationId }} />}
    {error ? <div className="creation-video-status" role="alert">
      <p>{error}</p>
      <button type="button" onClick={() => {
        setSource(undefined);
        setDimensions(undefined);
        setError('');
        setReload(value => value + 1);
      }}>Reload video</button>
    </div> : source ? <div className="creation-review-player"><div className="creation-video-frame" data-drawing={drawing}
      style={dimensions ? { width: `min(100%, ${dimensions.ratio} * var(--creation-video-height))` } : undefined}>
      <video ref={player} src={source} aria-label={video.title} data-artifact-id={video.id} data-revision={video.revision}
        preload="metadata" controls={!drawing} playsInline
        onError={event => {
          if (video.file || reload > 0) {
            setError('The video could not be played.');
            return;
          }
          resumeTime.current = event.currentTarget.currentTime;
          setSource(undefined);
          setReload(1);
        }}
        onLoadedMetadata={event => {
          const { videoWidth, videoHeight, duration } = event.currentTarget;
          if (resumeTime.current) {
            event.currentTarget.currentTime = resumeTime.current;
            resumeTime.current = 0;
          }
          if (videoWidth && videoHeight && Number.isFinite(duration)) setDimensions({ ratio: videoWidth / videoHeight, duration });
        }}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)} />
      {dimensions && !video.readOnly && <svg aria-hidden="true" viewBox="0 0 1000 1000" preserveAspectRatio="none"
        onPointerDown={startStroke} onPointerMove={extendStroke} onPointerUp={finishStroke}
        onPointerCancel={finishStroke} onLostPointerCapture={finishStroke}>
        {atStamp && [...strokes, inProgress].map((stroke, index) => <polyline key={index}
          points={stroke.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')} />)}
      </svg>}
    </div></div> : <p className="creation-video-status" role="status">Opening video…</p>}
    {dimensions && !error && !video.readOnly && <form className="creation-note" onSubmit={event => {
      event.preventDefault();
      if (!comment.trim() || !player.current || !canStage) return;
      onStage({ artifactId: video.id, seconds: Number((stamp ?? player.current.currentTime).toFixed(3)),
        comment: comment.trim(), strokes });
      setStaged(true);
      setComment('');
      setStamp(undefined);
      setStrokes([]);
      setDrawing(false);
    }}>
      {seek}
      <div className="creation-review-controls">
        <output aria-label="Video timestamp">{(stamp ?? time).toFixed(3)} s</output>
        <button type="button" aria-pressed={drawing} onClick={() => {
          player.current?.pause();
          setDrawing(value => !value);
        }}><HomeIcon name="pencil" /> Draw</button>
        <button type="button" disabled={!strokes.length} onClick={() => {
          setStrokes(current => current.slice(0, -1));
          if (strokes.length === 1 && !comment.trim()) setStamp(undefined);
        }}>Undo</button>
        {(desktop || strokes.length > 0) && <button type="button" className={desktop ? undefined : 'creation-icon-button'}
          aria-label="Clear marks" disabled={desktop && !strokes.length} onClick={() => {
          setStrokes([]);
          if (!comment.trim()) setStamp(undefined);
        }}><HomeIcon name="trash" /></button>}
      </div>
      <label className="creation-field">Frame note
        <textarea value={comment} rows={2} maxLength={2000} placeholder="Ask a question or describe a change here"
          onFocus={() => player.current?.pause()}
          onChange={event => {
            const next = event.currentTarget.value;
            setComment(next);
            setStaged(false);
            setStamp(value => next.trim() || strokes.length ? value ?? player.current?.currentTime : undefined);
          }} />
      </label>
      <div className="creation-actions">
        <span role="status">{staged ? 'Added to your message.' : !canStage ? 'Wait for the current response.' : ''}</span>
        <button type="submit" disabled={!canStage || !comment.trim()}>{note ? 'Update note' : 'Add to message'}</button>
      </div>
    </form>}
  </div>;
}

export function CreationPreview({ videos, request, conversationId, active, running, canStage, onStage, desktop, videoRequest, onSelect }: {
  videos: readonly ReviewVideo[];
  request: ApiRequest;
  conversationId: string;
  active: boolean;
  running: boolean;
  canStage: boolean;
  onStage: (note: VideoNote) => void;
  desktop?: Pick<ComponentProps<typeof DesktopCreationPanel>, 'heading' | 'expanded' | 'onExpand' | 'onClose'
    | 'onSkillChanged' | 'skillRequest' | 'selectedSkillId'>;
  videoRequest?: { id: string; note?: VideoNote };
  onSelect: (id: string) => void;
}) {
  const heading = useId();
  const [pinned, setPinned] = useState<string>();
  const video = videos.find(item => item.id === (videoRequest?.id ?? pinned)) ?? videos.at(-1);
  const revisions = videos.length > 1 && <select aria-label="Video to review" value={video?.id} onChange={event => onSelect(event.currentTarget.value)}>
        {videos.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>;
  const note = videoRequest?.note?.artifactId === video?.id ? videoRequest?.note : undefined;
  const player = video && <VideoReview onDraft={setPinned} key={JSON.stringify([video.id, note])} note={note} video={video} request={request} conversationId={conversationId}
    active={active} canStage={canStage} onStage={onStage} desktop={Boolean(desktop)} />;
  if (desktop) return <DesktopCreationPanel {...desktop} request={request} conversationId={conversationId} video={video}>
    {player ? <>{revisions}{player}</> : <div className="creation-desktop-empty" role="status">
      <h2>No video open</h2>
      <p>Describe a video in the composer or open a video from this chat to review it here.</p>
    </div>}
  </DesktopCreationPanel>;
  return <section className="creation-preview" aria-labelledby={heading}>
    <h3 className="app-sr-only" id={heading}>Preview</h3>
    {videos.length > 1 && <ul className="creation-video-list" aria-label="Videos in this chat">
      {videos.map(item => <li key={item.id}>
        <button type="button" aria-pressed={video?.id === item.id} onClick={() => onSelect(item.id)}>
          <HomeIcon name="play" /><span>{item.title}</span>
        </button>
      </li>)}
    </ul>}
    {player ?? <div className="creation-viewfinder">
        <div className="creation-frame-corners" aria-hidden="true" />
        <div className="creation-empty" role="status">
          <span aria-hidden="true"><HomeIcon name="film" /></span>
          <h3>{running ? 'Working on your request' : 'No video yet'}</h3>
          <p>{running ? 'Your video will appear here when it’s ready.' : 'Describe your video or attach reference footage.'}</p>
        </div>
      </div>}
  </section>;
}
