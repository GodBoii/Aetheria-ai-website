import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ApiRequest } from '../account-api';
import { historyError, parseHistoryFiles, parseHistoryTranscript, type HistoryFile, type HistorySession, type HistoryTranscript } from './history-data';

type LoadState<T> = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; value: T };

interface HistoryReaderProps {
  sessionId: string;
  session?: HistorySession;
  titleOverride?: string;
  request: ApiRequest;
  onBack: () => void;
  onResume: (sessionId: string, coder: boolean) => void;
  onRename: (sessionId: string, title: string) => void;
  onDelete: (sessionId: string, title: string) => void;
}

function HistoryContent({ sessionId, request, onClose }: { sessionId: string; request: ApiRequest; onClose: () => void }) {
  const [content, setContent] = useState<LoadState<HistoryFile[]>>({ kind: 'loading' });
  const [retry, setRetry] = useState(0);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void request(`/api/sessions/${encodeURIComponent(sessionId)}/content`, { signal })
      .then(parseHistoryFiles)
      .then(value => { if (!signal.aborted) setContent({ kind: 'ready', value }); })
      .catch((error: unknown) => {
        if (!signal.aborted) setContent({ kind: 'error', message: historyError(error, 'Could not load this conversation’s files.') });
      });
    return () => controller.abort();
  }, [request, retry, sessionId]);

  return (
    <aside className="history-content-sidebar" aria-label="Conversation content" onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
      <header>
        <h3>Content</h3>
        <button ref={close} className="history-icon" type="button" aria-label="Close session content" onClick={onClose}>×</button>
      </header>
      {content.kind === 'loading' && <p role="status">Loading content…</p>}
      {content.kind === 'error' && (
        <div className="history-state" role="alert">
          <p>{content.message}</p>
          <button className="history-button" type="button" onClick={() => {
            setContent({ kind: 'loading' });
            setRetry(value => value + 1);
          }}>Try again</button>
        </div>
      )}
      {content.kind === 'ready' && (content.value.length > 0 ? (
        <ul>
          {content.value.map(file => (
            <li key={file.id}>
              <strong>{file.name}</strong>
              {file.links.length > 0
                ? file.links.map(link => <a key={link.label} href={link.href} target="_blank" rel="noreferrer">{link.label}</a>)
                : <small>No preview available</small>}
            </li>
          ))}
        </ul>
      ) : <p>No files or terminal outputs in this conversation.</p>)}
    </aside>
  );
}

function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
      components={{
        a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        img: ({ alt, src }) => <img alt={alt ?? ''} src={src} loading="lazy" referrerPolicy="no-referrer" />,
        table: ({ children }) => <div className="history-table"><table>{children}</table></div>,
      }}
    >{children}</ReactMarkdown>
  );
}

export function HistoryReader({ sessionId, session, titleOverride, request, onBack, onResume, onRename, onDelete }: HistoryReaderProps) {
  const [transcript, setTranscript] = useState<LoadState<HistoryTranscript>>({ kind: 'loading' });
  const [showContent, setShowContent] = useState(false);
  const [retry, setRetry] = useState(0);
  const back = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    back.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void request(`/api/sessions/${encodeURIComponent(sessionId)}/history`, { signal })
      .then(parseHistoryTranscript)
      .then(value => { if (!signal.aborted) setTranscript({ kind: 'ready', value }); })
      .catch((error: unknown) => {
        if (!signal.aborted) setTranscript({ kind: 'error', message: historyError(error, 'Could not load this conversation.') });
      });
    return () => controller.abort();
  }, [request, retry, sessionId]);

  const details = transcript.kind === 'ready' ? transcript.value : null;
  const title = titleOverride ?? session?.title ?? details?.title ?? 'Conversation';
  const workspace = details?.workspace ?? session?.workspace;
  const project = details?.project ?? session?.project;

  return (
    <>
      <header className="history-reader-header" inert={showContent}>
        <h2><button ref={back} className="history-back" onClick={onBack} aria-label={`Back to chats from ${title}`} type="button">
          <span aria-hidden="true">←</span><span>{title}</span>
        </button></h2>
        {details && (
          <div className="history-reader-actions" aria-label="Conversation actions">
            <button className="history-action" type="button" onClick={() => onRename(sessionId, title)}>Rename</button>
            <button className="history-action" type="button" onClick={() => onDelete(sessionId, title)}>Delete</button>
            <button ref={content} className="history-button" type="button" aria-expanded={showContent} onClick={() => setShowContent(!showContent)}>Content</button>
          </div>
        )}
      </header>
      <div className="history-reader-body" inert={showContent}>
        {transcript.kind === 'loading' && <p className="history-state" role="status">Loading conversation…</p>}
        {transcript.kind === 'error' && (
          <div className="history-state" role="alert">
            <p>{transcript.message}</p>
            <button className="history-button" type="button" onClick={() => {
              setTranscript({ kind: 'loading' });
              setRetry(value => value + 1);
            }}>Try again</button>
          </div>
        )}
        {details && (
          <>
            <div className="history-resume">
              {workspace && <span>{workspace === 'coder' ? 'Coder Workspace' : 'Computer Workspace'}{project ? ` · ${project}` : ''}</span>}
              {workspace === 'computer'
                ? <span className="history-muted">Resume in the Aetheria desktop app</span>
                : <button className="history-button" type="button" onClick={() => onResume(sessionId, workspace === 'coder')}>Resume chat</button>}
            </div>
            {details.turns.length === 0 && <p className="history-state">This session has no conversation history.</p>}
            {details.turns.map(({ id, question, answer, activity }) => (
              <article className="history-turn" key={id}>
                {question && <section aria-label="Your message" className="history-user-message"><Markdown>{question}</Markdown></section>}
                <section aria-label="Aetheria’s response">
                  {activity.length > 0 && (
                    <details className="history-activity">
                      <summary>Agent activity · {activity.length}</summary>
                      {activity.map(item => (
                        <div key={item.id}>
                          <strong>{item.label}</strong>
                          {item.text && <pre>{item.text}</pre>}
                        </div>
                      ))}
                    </details>
                  )}
                  {answer && <Markdown>{answer}</Markdown>}
                </section>
              </article>
            ))}
          </>
        )}
      </div>
      {showContent && <HistoryContent sessionId={sessionId} request={request} onClose={() => {
        setShowContent(false);
        requestAnimationFrame(() => content.current?.focus());
      }} />}
    </>
  );
}
