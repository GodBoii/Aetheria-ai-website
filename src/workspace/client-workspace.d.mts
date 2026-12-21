export function mountWorkspace(options: {
  account: string;
  dark: boolean;
  closed: () => void;
  cloud: (body: { prompt: string; history: Array<{ prompt: string; reply: string }> }, signal: AbortSignal) => Promise<string>;
}): () => void;
