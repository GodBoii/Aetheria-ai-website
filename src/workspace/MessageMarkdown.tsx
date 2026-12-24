import { ChatVideo } from '../creation/VideoEditButton';
import { createContext, memo, useContext, useEffect, useState } from 'react';
import { OpenChat, chatUrl } from '../history/chat-links';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ApiRequest } from '../account-api';
import { parseHistoryFiles } from '../history/history-data';
import type { ConversationMedia } from './useConversation';
import { PreviewViewer } from './PreviewViewer';
import { presentationLink } from './presentation';
import { PresentationCard } from './PresentationCard';
import { HomeIcon } from '../home/HomeIcon';
import { OutputImage, OutputPreview, previewLanguage } from './OutputPreview';

const RenderOptions = createContext<{
  complete: boolean;
  media: readonly ConversationMedia[];
  previewedVideos?: ReadonlySet<string>;
  onOpenVideo?: (id: string) => void;
  session?: { id: string; request: ApiRequest };
}>({ complete: true, media: [] });

const mediaId = /^(?:image-artifact-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function GeneratedMedia({ artifactId, kind }: { artifactId: string; kind: 'image' | 'video' }) {
  const { session } = useContext(RenderOptions);
  const [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState<{ id: string; url?: string }>();
  const request = session?.request;
  const sessionId = session?.id;

  useEffect(() => {
    if (!sessionId || !request) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request(`/api/sessions/${encodeURIComponent(sessionId)}/content`, { signal }).then(value => {
      const file = parseHistoryFiles(value).find(item => item.id === `upload-${artifactId}`);
      const url = file?.links.find(link => link.label === 'Open file' && link.href.startsWith('https://'))?.href;
      if (!signal.aborted) setSaved({ id: artifactId, url });
    }).catch(() => {
      if (!signal.aborted) setSaved({ id: artifactId });
    });
    return () => controller.abort();
  }, [artifactId, request, sessionId, refresh]);

  const url = saved?.id === artifactId ? saved.url : undefined;
  if (!url && session && saved?.id !== artifactId) return <p role="status">Opening generated {kind}…</p>;
  if (!url) return <p role="status">Generated {kind} is unavailable. {session && <button onClick={() => setRefresh(value => value + 1)}>Retry</button>}</p>;
  if (kind === 'video' && session) return <ChatVideo id={artifactId} title="Generated video" url={url}
    request={session.request} conversationId={session.id} />;
  return <div className="output-generated-media">
    <PreviewViewer title="Generated Image" panByDefault>
      <img src={url} alt="Generated Image" loading="lazy" referrerPolicy="no-referrer" onError={() => {
        setSaved({ id: artifactId });
        if (!refresh) setRefresh(1);
      }} />
    </PreviewViewer>
    <a href={url} target="_blank" rel="noreferrer" download={`generated-${kind}`}>Open generated {kind}</a>
  </div>;
}

const Block: NonNullable<Components['pre']> = ({ node, children, ...props }) => {
  const { complete, media, previewedVideos, onOpenVideo } = useContext(RenderOptions);
  const code = node?.children[0];
  if (code?.type === 'element' && code.tagName === 'code') {
    const classes = code.properties.className;
    const language = Array.isArray(classes) ? classes.find(value => typeof value === 'string' && value.startsWith('language-')) : undefined;
    const name = typeof language === 'string' ? language.slice('language-'.length) : '';
    const source = code.children.flatMap(child => child.type === 'text' ? [child.value] : []).join('');
    const svgMarkup = /^\s*(?:<\?xml[^?]*\?>\s*)?<svg(?:\s|>)/i.test(source);
    const kind = previewLanguage(name) ?? (name === 'xml' && svgMarkup ? 'svg' : undefined);
    const artifactId = source.trim();
    if ((name === 'image' || name === 'video') && mediaId.test(artifactId)) {
      if (name === 'video' && previewedVideos?.has(artifactId)) {
        return onOpenVideo ? <button type="button" className="creation-video-reference" onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          onOpenVideo(artifactId);
        }}>
          <HomeIcon name="play" /> Video Canvas
        </button> : null;
      }
      if (media.some(item => item.artifactId === artifactId && item.kind === name)) return null;
      return complete ? <GeneratedMedia artifactId={artifactId} kind={name} /> : null;
    }
    if (complete && kind && artifactId) return <OutputPreview kind={kind} source={source} />;
  }
  return <pre {...props}>{children}</pre>;
};

const components: Components = {
  pre: Block,
  p: ({ node, children, ...props }) => {
    const child = node?.children[0];
    if (node?.children.length === 1 && child?.type === 'element' && child.tagName === 'img') {
      const alt = child.properties.alt;
      return <PreviewViewer title={typeof alt === 'string' && alt ? alt : 'Image preview'} panByDefault>{children}</PreviewViewer>;
    }
    return <p {...props}>{children}</p>;
  },
  a: ({ node, children, href, ...props }) => {
    const id = href && chatUrl.exec(href)?.[1];
    if (id) return <ChatCitation id={id}>{children}</ChatCitation>;
    if (href?.startsWith('#')) return <a {...props} href={href} onClick={event => {
      const target = event.currentTarget.closest('.conversation-markdown')?.querySelector<HTMLElement>('#' + CSS.escape(href.slice(1)));
      if (!target) return;
      event.preventDefault();
      target.tabIndex = -1;
      target.focus();
      target.scrollIntoView({ block: 'nearest' });
    }}>{children}</a>;
    const deck = href && presentationLink(href, typeof children === 'string' ? children : '');
    return deck ? <PresentationCard presentation={deck} /> : <a href={href} target="_blank" rel="noreferrer">{children}</a>;
  },
  img: ({ alt, src }) => src ? <OutputImage src={src} alt={alt ?? ''} /> : <span role="status">Image unavailable{alt ? `: ${alt}` : '.'}</span>,
  table: ({ children }) => <div className="message-table"><table>{children}</table></div>,
};

function ChatCitation({ id, children }: { id: string; children: React.ReactNode }) {
  const open = useContext(OpenChat);
  if (!open) return <>{children}</>;
  return <a href={`aios://chat/${id}`} onClick={event => {
    event.preventDefault();
    open(id);
  }}>{children}</a>;
}

// Media and controls may change while the Markdown syntax tree stays identical.
const ParsedMessage = memo(function ParsedMessage({ text }: { text: string }) {
  return <Markdown urlTransform={(url, key) => key === 'href' && chatUrl.test(url) ? url : defaultUrlTransform(url)} remarkPlugins={[remarkGfm]} skipHtml components={components}>{text}</Markdown>;
});

export function MessageMarkdown({ text, complete = true, media = [], session, previewedVideos, onOpenVideo }: {
  text: string;
  complete?: boolean;
  media?: readonly ConversationMedia[];
  session?: { id: string; request: ApiRequest };
  previewedVideos?: ReadonlySet<string>;
  onOpenVideo?: (id: string) => void;
}) {
  return <div className="conversation-markdown">
    <RenderOptions.Provider value={{ complete, media, session, previewedVideos, onOpenVideo }}>
      <ParsedMessage text={text} />
    </RenderOptions.Provider>
  </div>;
}
