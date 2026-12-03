import { useEffect, useId, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function Diagram({ source }: { source: string }) {
  const id = useId().replace(/[^a-z0-9_-]/gi, '');
  const [result, setResult] = useState<{ source: string; image?: string }>({ source: '' });

  useEffect(() => {
    if (!source || source.length > 20_000) return;
    let cancelled = false;
    void import('mermaid').then(async ({ default: mermaid }) => {
      if (cancelled) return;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: 20_000, suppressErrorRendering: true });
      const { svg } = await mermaid.render(`aetheria-diagram-${id}`, source);
      if (!cancelled) setResult({ source, image: `data:image/svg+xml,${encodeURIComponent(svg)}` });
    }).catch(() => {
      if (!cancelled) setResult({ source });
    });
    return () => { cancelled = true; };
  }, [id, source]);

  return result.source === source && result.image
    ? <img src={result.image} alt="Generated diagram" />
    : <code className="language-mermaid">{source}</code>;
}

export function MessageMarkdown({ text, complete = true }: { text: string; complete?: boolean }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
      code: ({ className, children, node: _node, ...props }) => (
        complete && className === 'language-mermaid' && typeof children === 'string'
          ? <Diagram source={children.trim()} />
          : <code {...props} className={className}>{children}</code>
      ),
    }}>{text}</Markdown>
  );
}
