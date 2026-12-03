import { setSelectedPresentationTemplate } from './presentation-templates.js';
import { openToolSettings } from './web-tool-settings.js';
import { readBrowserDevicePreferences } from './browser-device-preferences.js';
import { backendRequest } from './backend-api.js';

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
        case 'resume': {
            if (typeof request.id !== 'string') return;
            const payload = await backendRequest(`/sessions/${encodeURIComponent(request.id)}/history`);
            await chat.resumeConversation(request.id, { ...payload, title: payload.session_title });
            break;
        }
        case 'context': {
            if (!Array.isArray(request.sessions)) return;
            const ids = new Set();
            contextHandler.selectedContextSessions = request.sessions.slice(0, 20).flatMap(session => {
                if (!session || typeof session.id !== 'string' || typeof session.title !== 'string' || ids.has(session.id)) return [];
                ids.add(session.id);
                return [{ session_id: session.id, title: session.title }];
            });
            contextHandler.renderSessionChips();
            document.getElementById('floating-input')?.focus();
            break;
        }
        case 'deployment': {
            const project = request.project;
            if (!project || typeof project.site_id !== 'string' || typeof project.project_name !== 'string') return;
            document.dispatchEvent(new CustomEvent('project-workspace:start', { detail: { project } }));
            break;
        }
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
    document.addEventListener('click', event => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest('#sidebar-profile-btn, #profile-menu-btn, #sidebar-history-btn, #composer-history-btn');
        if (!button) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const type = button.matches('#sidebar-profile-btn, #profile-menu-btn') ? 'aetheria:show-account' : 'aetheria:show-history';
        window.parent.postMessage({ type }, origin);
    }, { capture: true });
    document.addEventListener('keydown', event => {
        if (event.key !== ',' || (!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat) return;
        event.preventDefault();
        window.parent.postMessage({ type: 'aetheria:show-account' }, origin);
    });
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
