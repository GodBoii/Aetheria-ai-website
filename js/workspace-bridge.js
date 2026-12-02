import { setSelectedPresentationTemplate } from './presentation-templates.js';
import { openToolSettings } from './web-tool-settings.js';
import { readBrowserDevicePreferences } from './browser-device-preferences.js';

const workspacePanels = {
    history: () => window.contextHandler.toggleWindow(true),
    tasks: () => window.todo.toggleWindow(true),
    coder: () => window.projectWorkspace.toggleFromMenu(),
    tools: () => openToolSettings(window.chat),
    voice: () => document.getElementById('voice-input-btn')?.click(),
    'smart-voice': () => window.voiceInputHandler.toggleIntelligentListening(),
    profile: () => window.aios.toggleProfileMenu(),
};

async function openRequest(request) {
    if (!request || typeof request !== 'object') return;
    const { chat, contextHandler, todo, fileAttachmentHandler } = window;
    switch (request.kind) {
        case 'panel':
            if (Object.hasOwn(workspacePanels, request.panel)) workspacePanels[request.panel]();
            break;
        case 'session':
            if (typeof request.id !== 'string') return;
            await contextHandler.loadSessionsInBackground();
            if (!contextHandler.loadedSessions.some(row => row.session_id === request.id)) {
                await contextHandler.loadSessionsInBackground({ force: true });
            }
            await contextHandler.showSessionDetails(request.id);
            break;
        case 'task': {
            if (typeof request.id !== 'string') return;
            await todo.fetchTasks();
            const task = todo.tasks.find(item => String(item.id) === request.id);
            if (task) todo.openDetailModal(task);
            else todo.toggleWindow(true);
            break;
        }
        case 'prompt': {
            if (typeof request.prompt !== 'string' || !Array.isArray(request.files)) return;
            const files = request.files.filter(file => file instanceof File);
            if (!request.prompt.trim() && files.length === 0) return;
            chat.startNewConversation();
            const input = document.getElementById('floating-input');
            input.value = request.prompt;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            if (typeof request.templateId === 'string') setSelectedPresentationTemplate(request.templateId);
            await fileAttachmentHandler.addFiles(files);
            if (files.length !== fileAttachmentHandler.getAttachedFiles().length) {
                input.focus();
                return;
            }
            chat.togglePlanMode(request.plan === true);
            chat.toggleUltraThinkMode(request.ultra === true);
            await chat.handleSendMessage(request.memory === true);
            break;
        }
    }
}

export function connectWorkspace() {
    if (window.parent === window) return;
    const { origin } = window.location;
    document.addEventListener('messageAdded', event => {
        if (event.detail?.role !== 'assistant' || (!document.hidden && window.frameElement?.hidden !== true)) return;
        const preferences = readBrowserDevicePreferences();
        if (preferences.nativeNotifications === false || preferences.runCompleteNotifications === false
            || !('Notification' in window) || Notification.permission !== 'granted') return;
        void navigator.serviceWorker.getRegistration().then(registration => {
            if (registration) return registration.showNotification('Aetheria AI', { body: 'Your response is ready.', icon: '/assets/icon.png' });
            new Notification('Aetheria AI', { body: 'Your response is ready.', icon: '/assets/icon.png' });
        }).catch(error => console.warn('[Workspace] Could not show completion notification:', error.message));
    });
    window.addEventListener('message', event => {
        if (event.origin !== origin || event.source !== window.parent) return;
        const message = event.data;
        if (message?.type === 'aetheria:open-workspace') {
            void openRequest(message.request).catch(() => window.chat.showNotification('Could not open this workspace action. Try again.', 'error'));
        } else if (message?.type === 'aetheria:workspace-theme' && ['dark', 'light'].includes(message.theme)) {
            window.aios.setTheme(message.theme);
        }
    });
    document.querySelectorAll('[data-return-home]').forEach(link => {
        link.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            window.voiceInputHandler?.stopAll?.({ discard: true });
            window.parent.postMessage({ type: 'aetheria:go-home' }, origin);
        });
    });
    window.parent.postMessage({ type: 'aetheria:workspace-ready' }, origin);
}
