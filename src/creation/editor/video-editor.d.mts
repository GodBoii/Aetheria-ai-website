import type { ApiRequest } from '../../account-api';

export function mountEditor(root: HTMLElement, options: {
  blob: Blob;
  name: string;
  scope: string;
  signal: AbortSignal;
  request: ApiRequest;
  save: (name: string, blob: Blob) => Promise<boolean>;
}): Promise<(() => void) | undefined>;
