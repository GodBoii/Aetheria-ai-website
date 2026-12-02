import { authService } from './auth-service.js';
import './pwa.js';

const app = document.querySelector('.app-container');
app.inert = true;
let starting = null;

async function startWorkspace() {
    if (starting) return starting;
    starting = (async () => {
        const startup = document.createElement('div');
        startup.className = 'workspace-startup';
        startup.setAttribute('role', 'status');
        startup.innerHTML = '<div class="workspace-spinner" aria-hidden="true"></div><p>Loading your workspace...</p>';
        document.body.appendChild(startup);
        try {
            if (!(await authService.init())) throw authService.lastError || new Error('Could not check your session.');
            if (!authService.isAuthenticated()) {
                window.top.location.replace(new URL('/', window.location.origin).href);
                return;
            }
            const { loadWorkspaceAssets } = await import('./workspace-assets.js');
            await loadWorkspaceAssets();
            const { initializeWorkspace } = await import('./app-workspace.js');
            await initializeWorkspace();
            if (window.parent !== window) {
                const { connectWorkspace } = await import('./workspace-bridge.js');
                connectWorkspace();
            }
            app.inert = false;
            startup.remove();
        } catch (error) {
            console.error('[Workspace] Startup failed:', error);
            startup.replaceChildren();
            const message = document.createElement('p');
            message.textContent = error.message || 'Could not load your workspace.';
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.textContent = 'Retry loading';
            retry.addEventListener('click', () => window.location.reload());
            startup.append(message, retry);
        }
    })();
    return starting;
}

await startWorkspace();
