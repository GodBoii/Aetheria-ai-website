import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { AnalyticsSettingsButton } from '../../AnalyticsSettingsButton';
import type { ApiRequest } from '../../account-api';
import { SupportPanel } from './SupportPanel';
import './account-sections.css';

type Section = 'capabilities' | 'about' | 'support';
type WorkspaceStatus = 'checking' | 'online' | 'unavailable';

const capabilities = [
  {
    title: 'Development Agent',
    description: 'Build and deploy websites, inspect projects, generate files, and run commands and tests in an Ubuntu execution workspace.',
    tags: ['Terminal', 'Deploy', 'Files'],
    icon: 'M8 6 2 12l6 6m8-12 6 6-6 6m-2-13-4 14',
    bars: 3,
  },
  {
    title: 'Knowledge Agent',
    description: 'Gather real-time information from multiple sources across the web, connect APIs, and synthesize research.',
    tags: ['Research', 'APIs', 'Data'],
    icon: 'm2 11 15-8 2 4-15 8zM10 13l-4 8m6-8 4 8m-5-7v7m7-17 3-1 1 2-2 2',
    bars: 3,
  },
  {
    title: 'Reasoning Engine',
    description: 'Break complex requests into steps, compare approaches, and review a plan before running it.',
    tags: ['Planning', 'Analysis', 'Strategy'],
    icon: 'M9 18v-2a5 5 0 1 1 6 0v2M9 18h6m-6 3h6M12 2v1m8 8h2M2 11h2m14-5 2-2M6 6 4 4',
    bars: 4,
  },
  {
    title: 'Image Generation',
    description: 'Create images from text for creative projects, design mockups, and presentations.',
    tags: ['Creative', 'Design'],
    icon: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM21 15l-5-5L5 21m5-12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z',
    bars: 3,
  },
  {
    title: 'System Automation',
    description: 'Use the Aetheria desktop app to automate screen, keyboard, mouse, and application interactions.',
    tags: ['Automation', 'Control'],
    icon: 'M12 6V3m-2 0h4M6 6h12a2 2 0 0 1 2 2v10H4V8a2 2 0 0 1 2-2Zm2 5h1m6 0h1m-7 4h6M2 10v4m20-4v4M7 18v3m10-3v3',
    bars: 5,
    desktop: true,
  },
  {
    title: 'Web Automation',
    description: 'Work in a browser to navigate pages, fill forms, and collect information for your tasks.',
    tags: ['Browser', 'Research'],
    icon: 'M21 12a9 9 0 1 0-9 9m-9-9h18m-9-9a17 17 0 0 1 3 8m-3-8a17 17 0 0 0 0 18m2-7 7 3-3 1-1 3-3-7Z',
    bars: 4,
  },
  {
    title: 'Presentations',
    description: 'Create PowerPoint presentations from prompts, files, and outlines. Choose a template, preview slides, and refine the deck in chat.',
    tags: ['PowerPoint', 'Templates', 'Slides'],
    icon: 'M3 4h18M4 4v12h16V4m-8 12v5m-4 0 4-3 4 3M8 8h8m-8 4h5',
  },
  {
    title: 'File Storage',
    description: 'Upload and organize files in your account vault. Bring documents and images into conversations and keep generated files for later tasks.',
    tags: ['Uploads', 'Documents', 'Files'],
    icon: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm1 14v4m12-4v4m-2-9a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-4-4v8m-4-4h8',
  },
  {
    title: 'Memory',
    description: 'Save preferences and useful context for future conversations. Review, edit, or remove saved memories from your account.',
    tags: ['Preferences', 'Context', 'Recall'],
    icon: 'M12 6a3 3 0 0 0-6-1 3 3 0 0 0-3 3c0 1 .5 2 1 2a4 4 0 0 0 1 7 4 4 0 0 0 7 1 4 4 0 0 0 7-1 4 4 0 0 0 1-7c.5 0 1-1 1-2a3 3 0 0 0-3-3 3 3 0 0 0-6 1v12m-6-7h3m6 2h3',
  },
];

function ExternalLink({ href, children, className }: { href: string; children: string; className?: string }) {
  return <a href={href} className={className} target="_blank" rel="noopener noreferrer">{children}<span aria-hidden="true"> ↗</span></a>;
}

function Capabilities({ request }: { request: ApiRequest }) {
  const [status, setStatus] = useState<WorkspaceStatus>('checking');

  useEffect(() => {
    const controller = new AbortController();
    void request('/api/health', { signal: controller.signal }).then(
      result => {
        if (controller.signal.aborted) return;
        setStatus(result && typeof result === 'object' && 'status' in result && result.status === 'ok' ? 'online' : 'unavailable');
      },
      () => { if (!controller.signal.aborted) setStatus('unavailable'); },
    );
    return () => controller.abort();
  }, [request]);

  const availability = {
    checking: 'Checking workspace connection…',
    online: 'Workspace connected',
    unavailable: 'Workspace connection unavailable',
  };

  return (
    <section aria-labelledby="account-capabilities-heading">
      <h3 className="account-section-heading" id="account-capabilities-heading">What Aetheria ai Can Do</h3>
      <p className="account-capabilities-intro">
        Ask Aetheria ai to build software, research the web, create presentations and images, or work with your browser. Use files and saved memories to give each task context.
      </p>
      <div className="account-capabilities-grid">
        {capabilities.map(({ title, description, tags, icon, bars, desktop }) => (
          <article className="account-capability" key={title}>
            <div className="account-capability-icon-row" aria-hidden="true">
              <span className="account-section-icon">
                <svg viewBox="0 0 24 24"><path d={icon} /></svg>
              </span>
              {bars && <span className="account-capability-bars">{Array.from({ length: bars }, (_, index) => <span key={index} />)}</span>}
            </div>
            <h4>{title}</h4>
            <p>{description}</p>
            <ul>{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>
            {desktop && <ExternalLink href="https://aetheriaai.online/download" className="account-capability-download">Download the desktop app</ExternalLink>}
          </article>
        ))}
      </div>
      <div className="account-capabilities-status" data-status={status} role="status">
        <span aria-hidden="true" />{availability[status]}
      </div>
    </section>
  );
}

function About() {
  return (
    <section className="account-about" aria-labelledby="account-about-heading">
      <h3 className="account-section-heading" id="account-about-heading">About Aetheria ai</h3>
      <p className="account-about-version">Web app version {version}</p>
      <p>Aetheria ai intelligently orchestrates specialized agents and plugins to handle complex, multi-step tasks through natural conversation.</p>
      <div className="account-about-links">
        <ExternalLink href="https://aetheriaai.online/privacy-policy">Privacy Policy</ExternalLink>
        <ExternalLink href="https://aetheriaai.online/terms">Terms of Service</ExternalLink>
        <ExternalLink href="https://github.com/GodBoii/Aetheria-ai-website#readme">Documentation</ExternalLink>
        <ExternalLink href="https://www.flaticon.com/uicons">Uicons by Flaticon</ExternalLink>
        <AnalyticsSettingsButton />
      </div>
    </section>
  );
}

export function AccountSections({ section, request, theme }: {
  section: Section | null;
  request: ApiRequest;
  theme?: 'dark' | 'light';
}) {
  return (
    <div className="account-information-sections" data-section-theme={theme} hidden={section === null}>
      {section === 'capabilities' && <Capabilities request={request} />}
      {section === 'about' && <About />}
      <SupportPanel request={request} active={section === 'support'} />
    </div>
  );
}
