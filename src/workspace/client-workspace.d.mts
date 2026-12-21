export function mountWorkspace(options: {
  account: string;
  origin: string;
  history: (path: string, signal: AbortSignal) => Promise<unknown>;
  dark: boolean;
  closed: () => void;
  cloud: (body: { prompt: string; history: Array<{ prompt: string; reply: string }> }, signal: AbortSignal) => Promise<string>;
}): () => void;
