import academicCover from './assets/academic.jpg';
import modernCover from './assets/aetheria_modern.jpg';
import corporateCover from './assets/corporate_gradient.jpg';
import portfolioCover from './assets/creative_portfolio.jpg';
import executiveCover from './assets/executive.jpg';
import minimalCover from './assets/minimal_zen.jpg';
import pitchCover from './assets/startup_pitch.jpg';
import techCover from './assets/tech_dark.jpg';
import ventureCover from './assets/venture_blueprint.jpg';

export const featureSlides = [
  { title: 'Create Presentations', description: 'Create slide decks with nine distinct design systems and AI-generated illustrations.', image: '/assets/stock1.png' },
  { title: 'Build & Deploy', description: 'Full-stack web development with live preview and one-click deployment to production.', image: '/assets/stock3_rocket.png' },
  { title: 'Computer Agent', description: 'AI-powered desktop automation that sees and controls your screen natively.', image: '/assets/stock5_sandbox.png' },
  { title: 'Coder Workspace', description: 'Write, debug, and ship code with an integrated cloud and local development environment.', image: '/assets/stock2_github.png' },
];

export const shortcuts = {
  templates: { icon: 'presentation', label: 'Create slides' },
  website: { icon: 'browser', label: 'Build website' },
  sessions: { icon: 'history', label: 'Past Chats' },
  tasks: { icon: 'list', label: 'Tasks' },
  design: { icon: 'design', label: 'Design' },
  coding: { icon: 'code', label: 'Build with code' },
  research: { icon: 'search', label: 'Research a topic' },
  writing: { icon: 'pencil', label: 'Write and edit' },
} as const;

export type Shortcut = keyof typeof shortcuts;
const defaultShortcuts: readonly Shortcut[] = ['templates', 'website', 'sessions', 'tasks', 'design'];
const goalShortcuts = new Map<string, Shortcut>([
  ['coding', 'coding'], ['research', 'research'], ['writing', 'writing'], ['slides', 'templates'], ['tasks', 'tasks'],
]);

export function getShortcuts(goals: readonly string[]) {
  const personalized = goals.flatMap((goal) => {
    const shortcut = goalShortcuts.get(goal);
    return shortcut ? [shortcut] : [];
  });

  return [...new Set([...personalized, ...defaultShortcuts])];
}

export const promptStarters = {
  website: [
    { icon: 'browser', title: 'Landing Page', description: 'Modern responsive landing page', prompt: 'Create a modern, responsive landing page with a hero section, feature highlights, testimonials, and a call-to-action footer.' },
    { icon: 'case', title: 'Portfolio', description: 'Personal portfolio website', prompt: 'Build a personal portfolio website with a project showcase grid, about section, skills display, and contact form.' },
    { icon: 'chart', title: 'Dashboard', description: 'Admin analytics dashboard', prompt: 'Design an admin dashboard with interactive charts, data tables, sidebar navigation, and notification center.' },
    { icon: 'store', title: 'E-commerce', description: 'Product catalog with cart', prompt: 'Build a product catalog page with category filters, search functionality, product cards with ratings, and a shopping cart drawer.' },
  ],
  design: [
    { icon: 'phone', title: 'Mobile App UI', description: 'App interface with navigation', prompt: 'Design a mobile app interface with bottom tab navigation, card-based content layout, and smooth transitions.' },
    { icon: 'login', title: 'Auth Flow', description: 'Login and signup screens', prompt: 'Create a modern authentication flow with login, signup, and forgot password screens using glassmorphism design.' },
    { icon: 'sliders', title: 'Settings Page', description: 'Clean settings with controls', prompt: 'Design a clean settings page with toggle switches, dropdown selectors, and organized preference sections.' },
    { icon: 'pie', title: 'Data Visualization', description: 'Analytics with charts', prompt: 'Create an analytics dashboard with interactive pie charts, line graphs, metric cards, and data filtering controls.' },
  ],
  coding: [
    { icon: 'code', title: 'Plan a project', description: 'Turn an idea into a build plan', prompt: 'Help me plan a coding project. Ask what I want to build, then suggest the smallest useful first milestone.' },
    { icon: 'search', title: 'Debug a problem', description: 'Work through the symptoms with context', prompt: 'Help me debug a coding problem. Ask for the error, what I expected, and the smallest relevant code sample.' },
  ],
  research: [
    { icon: 'search', title: 'Explore a topic', description: 'Start with an overview and sources', prompt: 'Help me research a topic. Ask what I want to learn, then suggest a research plan and credible sources.' },
    { icon: 'list', title: 'Compare options', description: 'Work through evidence and tradeoffs', prompt: 'Help me compare some options. Ask me what I’m deciding and which criteria matter to me.' },
  ],
  writing: [
    { icon: 'pencil', title: 'Draft something', description: 'Start with the audience and purpose', prompt: 'Help me draft a piece of writing. Ask me what I’m writing, who it’s for, and what it needs to accomplish.' },
    { icon: 'edit', title: 'Improve a draft', description: 'Revise for clarity and flow', prompt: 'Help me improve a draft for clarity and flow. Ask me to paste it and tell you the intended audience.' },
  ],
} as const;

export const presentationTemplates = [
  { id: 'venture_blueprint', name: 'Venture Blueprint', description: 'Premium pitch and business deck with bold left-rail titles, editorial image zones, and investor-grade evidence layouts.', cover: ventureCover },
  { id: 'aetheria_modern', name: 'Aetheria Modern', description: 'Clean editorial deck for AI strategy and product narratives.', cover: modernCover },
  { id: 'executive', name: 'Executive Boardroom', description: 'Refined boardroom aesthetic with crisp data hierarchy.', cover: executiveCover },
  { id: 'startup_pitch', name: 'Startup Pitch', description: 'High-contrast dark deck with bold metrics for investors.', cover: pitchCover },
  { id: 'academic', name: 'Academic Research', description: 'Formal scholarly layout with readable evidence and citations.', cover: academicCover },
  { id: 'creative_portfolio', name: 'Creative Portfolio', description: 'Bold expressive deck with vibrant gradients and asymmetric layouts.', cover: portfolioCover },
  { id: 'minimal_zen', name: 'Minimal Zen', description: 'Ultra-clean whitespace design with restrained single-accent palette.', cover: minimalCover },
  { id: 'tech_dark', name: 'Tech Neon', description: 'Dark engineering theme with electric neon accents and sharp edges.', cover: techCover },
  { id: 'corporate_gradient', name: 'Corporate Horizon', description: 'Professional gradient-rich layout for corporate presentations.', cover: corporateCover },
];
