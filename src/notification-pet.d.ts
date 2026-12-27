export function mountNotificationPet(onOpen: (id: string) => void): () => void;
export function setPetTheme(theme: 'light' | 'dark'): void;
export function notifyChat(message: string, type: 'success' | 'warning' | 'error' | 'info', conversationId?: string): void;
export function mountCreationPet(button: HTMLButtonElement, signal: AbortSignal): void;
