import './notification-pet.css';

// One Aetheria messenger, one speech bubble. Pending messages keep their own
// clocks, which only run while that message is visible and the user is away.
const DEFAULT_DURATION = 5000;
const MAX_PENDING = 20;
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
const CLOSE_ICON = `${SVG_OPEN}<path d="m7 7 10 10M17 7 7 17"/></svg>`;
const NEXT_ICON = `${SVG_OPEN}<path d="m9 6 6 6-6 6"/></svg>`;
const LABELS = { success: 'All done', error: 'Needs attention', warning: 'A heads-up', info: 'An update', connection: 'Offline' };

const PET_MARKUP = `<span class="pet-character" aria-hidden="true">
    <canvas class="pet-particles" width="336" height="348"></canvas>
    <svg viewBox="0 0 112 116" fill="none" focusable="false">
        <g class="pet-face">
            <path class="pet-eyes" d="M46 54v8 M66 54v8"/>
            <path class="pet-happy-eyes" d="M41 60q5-9 10 0 M61 60q5-9 10 0"/>
            <path class="pet-brows" d="M41 49l8-4 M63 45l8 4"/>
        </g>
    </svg>
</span>`;

// Spiral sampling packs the face tightly and leaves the four tips airy.
// Each particle follows the changing contour without random per-frame jitter.
function createParticlePet(container, reducedMotion, signal) {
    const canvas = container.querySelector('.pet-particles');
    const ctx = canvas.getContext('2d');
    if (!ctx) return () => {};
    ctx.scale(3, 3);
    ctx.translate(56, 58);
    ctx.fillStyle = '#24272b';
    const points = Array.from({ length: 1150 }, (_, i) => ({
        angle: i * Math.PI * (3 - Math.sqrt(5)),
        depth: Math.sqrt(i / 1150),
        phase: i * 1.73,
        size: 1.5 + 0.6 * Math.sin(i * 37)
    }));

    let orbit = 0;
    function draw(time, gathering, delta = 0) {
        ctx.clearRect(-56, -58, 112, 116);
        const connecting = container.dataset.mood === 'connection';
        const breath = Math.sin(time * 2.2);
        for (const { angle, depth, phase, size } of points) {
            const edge = depth ** 4;
            const drift = Math.sin(phase + time * 1.8);
            const theta = angle + time * 0.22 + edge * (0.18 * drift + gathering);
            const tip = Math.cos(2 * theta + 0.14 * breath) ** 6;
            const radius = depth * (26 + breath + 19 * depth * tip)
                + edge * (5 * drift + 12 * gathering);
            const twist = theta + edge * 0.12 * Math.sin(time * 1.6 + angle * 2);
            ctx.globalAlpha = 1 - edge * (0.55 + 0.32 * drift);
            ctx.beginPath();
            ctx.arc(radius * Math.cos(twist), radius * Math.sin(twist),
                size * (1 - 0.36 * edge), 0, 2 * Math.PI);
            ctx.fill();
        }
        // A pair of moving trails picks up speed during reconnection.
        orbit += delta * (connecting ? 2.6 : 0.72);
        for (let i = 0; i < 36; i++) {
            const tail = (i % 18) / 18;
            const angle = orbit - tail * 1.7 + (i < 18 ? 0 : Math.PI);
            const radius = 43 + 5 * Math.sin(i * 14 + time);
            ctx.globalAlpha = (1 - tail) * (connecting ? 1 : 0.68);
            ctx.beginPath();
            ctx.arc(radius * Math.cos(angle), radius * Math.sin(angle), 2 - tail, 0, 2 * Math.PI);
            ctx.fill();
        }
    }

    let frame;
    let start;
    let last;
    function animate(now) {
        if (now - last >= 32) {
            const elapsed = (now - start) / 1000;
            draw(elapsed, Math.max(0, 1 - elapsed / 0.65) ** 2, (now - last) / 1000);
            last = now;
        }
        frame = requestAnimationFrame(animate);
    }

    function sync() {
        if (document.hidden || !container.classList.contains('has-notifications') || reducedMotion.matches) {
            cancelAnimationFrame(frame);
            frame = undefined;
            if (!document.hidden && !container.inert) draw(0, 0);
        } else if (frame === undefined) {
            start = last = performance.now();
            draw(0, 1);
            frame = requestAnimationFrame(animate);
        }
    }
    reducedMotion.addEventListener('change', sync, { signal });
    document.addEventListener('visibilitychange', sync, { signal });
    signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true });
    return sync;
}

export function mountCreationPet(button, signal) {
    button.innerHTML = PET_MARKUP;
    const sync = createParticlePet(button, window.matchMedia('(prefers-reduced-motion: reduce)'), signal);
    sync();
}

class NotificationService {
    constructor(onOpen) {
        this.controller = new AbortController();
        this.onOpen = onOpen;
        this.notifications = [];
        this.activeId = null;
        this.collapsed = false;
        this.interacting = false;
        this.dragging = false;
        this.focusOrigin = null;
        this._reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.createContainer();
        this.syncParticles = createParticlePet(this.container, this._reducedMotion, this.controller.signal);
        document.addEventListener('visibilitychange', () => {
            this.container.classList.toggle('is-background', document.hidden);
            this.syncTimers();
        }, { signal: this.controller.signal });
        this.resizeObserver = new ResizeObserver(() => {
            const active = this.active();
            if (active && !this.collapsed) this.addDisclosure(active);
        });
        this.resizeObserver.observe(this.speech);
    }

    createContainer() {
        this.container = document.createElement('section');
        this.container.className = 'unified-notification-container';
        this.container.setAttribute('aria-label', 'Aetheria notifications');
        this.container.inert = true;
        this.container.innerHTML = `<div class="notification-speech" id="aetheria-pet-speech"></div>
            <button type="button" class="notification-pet" aria-label="Hide notification" aria-expanded="true" aria-controls="aetheria-pet-speech">
                ${PET_MARKUP}<span class="pet-message-count" aria-hidden="true"></span>
            </button>
            <div class="notification-announcer" role="status" aria-atomic="true"></div>
            <div class="notification-announcer notification-urgent" role="alert" aria-atomic="true"></div>`;
        this.speech = this.container.querySelector('.notification-speech');
        this.pet = this.container.querySelector('.notification-pet');
        document.body.appendChild(this.container);
        this.pet.addEventListener('click', () => {
            this.collapsed = !this.collapsed;
            this.updatePet();
            this.syncTimers();
        });
        this.container.addEventListener('pointerenter', (event) => {
            if (event.pointerType === 'touch') return;
            this.interacting = true;
            this.syncTimers();
        });
        this.container.addEventListener('pointerleave', () => {
            this.interacting = false;
            this.pet.style.removeProperty('--pet-look-x');
            this.pet.style.removeProperty('--pet-look-y');
            this.syncTimers();
        });
        this.container.addEventListener('pointermove', (event) => {
            if (event.pointerType === 'touch' || this.prefersReducedMotion()) return;
            const rect = this.pet.getBoundingClientRect();
            this.pet.style.setProperty('--pet-look-x', `${Math.max(-3, Math.min(3, (event.clientX - rect.x - rect.width / 2) / 35))}px`);
            this.pet.style.setProperty('--pet-look-y', `${Math.max(-2, Math.min(2, (event.clientY - rect.y - rect.height / 2) / 45))}px`);
        });
        this.container.addEventListener('focusin', (event) => {
            if (event.relatedTarget && !this.container.contains(event.relatedTarget)) this.focusOrigin = event.relatedTarget;
            this.syncTimers();
        });
        this.container.addEventListener('focusout', () => queueMicrotask(() => this.syncTimers()));
        this.container.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (this.activeId) this.remove(this.activeId);
        });
    }

    show(message, type, conversationId) {
        const duration = type === 'connection' ? null : DEFAULT_DURATION;
        const id = `notification-${crypto.randomUUID()}`;
        const element = document.createElement('article');
        element.className = `unified-notification notification-${type}`;
        element.dataset.notificationId = id;
        element.hidden = true;
        element.innerHTML = `<div class="notification-surface">
            <header class="notification-heading"><span class="notification-name">Aetheria</span>
                <span class="notification-type"></span>
                <button type="button" class="notification-close" aria-label="Dismiss notification">${CLOSE_ICON}</button>
            </header>
            <div class="notification-content"><p class="notification-message is-collapsed" id="${id}-message"></p></div>
            <div class="notification-actions"></div>
            <span class="notification-progress-fill" aria-hidden="true"></span>
        </div>`;
        element.querySelector('.notification-type').textContent = LABELS[type];
        element.querySelector('.notification-message').textContent = message;
        element.querySelector('.notification-close').addEventListener('click', (event) => {
            event.stopPropagation();
            this.remove(id);
        });
        const notification = { id, element, surface: element.firstElementChild, type, duration, message,
            conversationId, expanded: false, timer: null, isLeaving: false };
        if (conversationId) {
            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'notification-open';
            open.textContent = 'Open chat';
            open.addEventListener('click', () => {
                this.remove(id);
                this.onOpen(conversationId);
            });
            element.querySelector('.notification-actions').appendChild(open);
        }
        this.setupSwipe(notification);
        this.addNotification(notification);
    }

    clear() { [...this.notifications].forEach(item => this.remove(item.id)); }

    active() { return this.notifications.find(item => item.id === this.activeId && !item.isLeaving); }
    pending() { return this.notifications.filter(item => !item.isLeaving); }
    priority(item) { return item.type === 'error' || item.type === 'connection' ? 3 : item.type === 'warning' ? 2 : 1; }

    addNotification(notification) {
        this.notifications.push(notification);
        this.speech.appendChild(notification.element);
        const active = this.active();
        if (!active || (!this.shouldHoldTimers() && this.priority(notification) > this.priority(active))) {
            this.select(notification);
        }
        // Keep memory bounded during long automated runs. Preserve connection
        // state and the current message; evict routine notices before failures.
        while (this.pending().length > MAX_PENDING) {
            const candidates = this.pending().filter(item => item.id !== this.activeId && item.type !== 'connection');
            candidates.sort((a, b) => this.priority(a) - this.priority(b));
            if (!candidates[0]) break;
            this.detach(candidates[0]);
        }
        this.updatePet();
        this.syncTimers();
    }

    select(notification) {
        const hadFocus = this.speech.contains(document.activeElement);
        this.notifications.forEach(item => { item.element.hidden = item !== notification; });
        this.activeId = notification.id;
        this.collapsed = false;
        this.container.inert = false;
        this.container.classList.add('has-notifications');
        this.syncParticles();
        this.addDisclosure(notification);
        this.updatePet();
        if (!notification.timer && notification.duration) {
            // This invisible WAAPI clock retains exact remaining time when paused.
            notification.timer = notification.element.querySelector('.notification-progress-fill').animate(
                [{ opacity: 0 }, { opacity: 0 }], { duration: notification.duration });
            notification.timer.onfinish = () => this.remove(notification.id);
        }
        if (!this.prefersReducedMotion()) {
            notification.element.animate([
                { opacity: 0, transform: 'translateY(8px) scale(0.98)' },
                { opacity: 1, transform: 'translateY(0) scale(1)' }
            ], { duration: 350, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
        }
        if (hadFocus) notification.element.querySelector('button').focus({ preventScroll: true });
        const urgent = notification.type === 'error' || notification.type === 'warning';
        const announcer = this.container.querySelector(urgent ? '.notification-urgent' : '[role="status"]');
        this.container.querySelectorAll('.notification-announcer').forEach(node => { node.textContent = ''; });
        announcer.textContent = `${notification.element.querySelector('.notification-type').textContent}. ${notification.message}`;
        this.syncTimers();
    }

    addDisclosure(notification) {
        const message = notification.element.querySelector('.notification-message');
        if (notification.element.querySelector('.notification-details') || message.scrollHeight <= message.clientHeight + 1) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'notification-details';
        button.textContent = 'Read more';
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', message.id);
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            notification.expanded = !notification.expanded;
            message.classList.toggle('is-collapsed', !notification.expanded);
            button.setAttribute('aria-expanded', String(notification.expanded));
            button.textContent = notification.expanded ? 'Show less' : 'Read more';
            if (notification.expanded) message.tabIndex = 0;
            else message.removeAttribute('tabindex');
            this.syncTimers();
        });
        message.after(button);
    }

    updatePet() {
        const pending = this.pending();
        const active = this.active();
        if (pending.length === 0) {
            if (this.container.contains(document.activeElement) && this.focusOrigin?.isConnected) {
                this.focusOrigin.focus({ preventScroll: true });
            }
            this.container.classList.remove('has-notifications');
            this.syncParticles();
            this.container.inert = true;
            this.interacting = false;
            return;
        }
        this.container.classList.toggle('is-tucked', this.collapsed);
        this.speech.inert = this.collapsed;
        this.speech.setAttribute('aria-hidden', String(this.collapsed));
        this.pet.setAttribute('aria-expanded', String(!this.collapsed));
        this.pet.setAttribute('aria-label', `${this.collapsed ? 'Show' : 'Hide'} notification${pending.length > 1 ? `, ${pending.length} messages` : ''}`);
        const count = this.pet.querySelector('.pet-message-count');
        count.textContent = pending.length > 1 ? String(pending.length) : '';
        if (active) {
            this.container.dataset.mood = active.type;
            let next = active.element.querySelector('.notification-next');
            if (pending.length > 1 && !next) {
                next = document.createElement('button');
                next.type = 'button';
                next.className = 'notification-next';
                next.addEventListener('click', (event) => {
                    event.stopPropagation();
                    const items = this.pending();
                    const index = items.findIndex(item => item.id === this.activeId);
                    this.select(items[(index + 1) % items.length]);
                    this.active().element.querySelector('.notification-next')?.focus({ preventScroll: true });
                });
                active.element.querySelector('.notification-actions').appendChild(next);
            }
            if (next) {
                next.hidden = pending.length < 2;
                next.innerHTML = `<span>${pending.length - 1} more</span>${NEXT_ICON}`;
                next.setAttribute('aria-label', `Next notification, ${pending.length - 1} more`);
            }
            let clear = active.element.querySelector('.notification-clear');
            if (pending.length > 1 && !clear) {
                clear = document.createElement('button');
                clear.type = 'button';
                clear.className = 'notification-clear';
                clear.textContent = 'Dismiss all';
                clear.addEventListener('click', (event) => {
                    event.stopPropagation();
                    this.clear();
                });
                active.element.querySelector('.notification-actions').appendChild(clear);
            }
            if (clear) clear.hidden = pending.length < 2;
        }
    }

    remove(id) {
        const notification = this.notifications.find(item => item.id === id);
        if (!notification || notification.isLeaving) return;
        notification.isLeaving = true;
        notification.timer?.cancel();
        if (id !== this.activeId) {
            this.detach(notification);
            this.updatePet();
            return;
        }
        const hadFocus = notification.element.contains(document.activeElement) || document.activeElement === this.pet;
        notification.element.inert = true;
        notification.element.classList.add('hide');
        if (this.pending().length === 0) {
            this.container.classList.remove('has-notifications');
            this.syncParticles();
            this.container.inert = true;
            this.interacting = false;
            if (hadFocus && this.focusOrigin?.isConnected) this.focusOrigin.focus({ preventScroll: true });
        } else if (hadFocus) this.pet.focus({ preventScroll: true });
        notification.exitTimeout = window.setTimeout(() => {
            this.detach(notification);
            // A new arrival may already have taken over during the exit.
            if (!this.active()) {
                const next = this.pending().sort((a, b) => this.priority(b) - this.priority(a))[0];
                if (next) {
                    this.select(next);
                    if (hadFocus && document.activeElement === this.pet) next.element.querySelector('button').focus({ preventScroll: true });
                }
            }
            this.updatePet();
            this.syncTimers();
        }, this.prefersReducedMotion() ? 0 : 200);
    }

    detach(notification) {
        if (notification.element.contains(document.activeElement)) this.pet.focus({ preventScroll: true });
        notification.timer?.cancel();
        window.clearTimeout(notification.exitTimeout);
        notification.element.remove();
        this.notifications = this.notifications.filter(item => item !== notification);
        if (this.activeId === notification.id) this.activeId = null;
    }

    setupSwipe(notification) {
        const surface = notification.surface;
        let pointerId = null;
        let startX = 0;
        let distance = 0;
        const reset = () => {
            pointerId = null;
            distance = 0;
            this.dragging = false;
            surface.style.transform = '';
            surface.style.opacity = '';
            notification.element.classList.remove('is-dragging');
            this.syncTimers();
        };
        surface.addEventListener('pointerdown', (event) => {
            if (pointerId !== null || notification.isLeaving || event.target.closest('button') || event.button !== 0) return;
            pointerId = event.pointerId;
            startX = event.clientX;
            surface.setPointerCapture(pointerId);
            this.dragging = true;
            this.syncTimers();
        });
        surface.addEventListener('pointermove', (event) => {
            if (event.pointerId !== pointerId) return;
            distance = Math.max(0, event.clientX - startX);
            if (distance < 6) return;
            notification.element.classList.add('is-dragging');
            surface.style.transform = `translateX(${distance}px)`;
            surface.style.opacity = String(Math.max(0.2, 1 - distance / 250));
        });
        surface.addEventListener('pointerup', (event) => {
            if (event.pointerId !== pointerId) return;
            if (distance > 6) {
                const suppressClick = click => { click.preventDefault(); click.stopPropagation(); };
                notification.element.addEventListener('click', suppressClick, { capture: true, once: true });
                window.setTimeout(() => notification.element.removeEventListener('click', suppressClick, true), 350);
            }
            if (distance >= 82) this.remove(notification.id);
            reset();
        });
        surface.addEventListener('lostpointercapture', reset);
        surface.addEventListener('pointercancel', reset);
    }

    shouldHoldTimers() {
        return this.interacting || this.dragging || this.collapsed || document.hidden
            || this.container.contains(document.activeElement) || Boolean(this.active()?.expanded);
    }

    syncTimers() {
        const hold = this.shouldHoldTimers();
        this.notifications.forEach(item => {
            if (!item.timer || item.isLeaving) return;
            if (hold || item.id !== this.activeId) item.timer.pause();
            else if (item.timer.playState === 'paused') item.timer.play();
        });
    }

    prefersReducedMotion() { return this._reducedMotion.matches; }

    destroy() {
        this.controller.abort();
        this.resizeObserver.disconnect();
        this.notifications.forEach(item => this.detach(item));
        this.container.classList.remove('has-notifications');
        this.container.inert = true;
        this.syncParticles();
        this.container.remove();
    }
}

let messenger;

export function mountNotificationPet(onOpen) {
    const pet = new NotificationService(onOpen);
    messenger = pet;
    const offline = () => {
        if (!pet.pending().some(item => item.type === 'connection')) {
            pet.show('You’re offline. Aetheria will reconnect automatically.', 'connection');
        }
    };
    const online = () => {
        pet.show('You’re back online.', 'success');
        pet.pending().filter(item => item.type === 'connection').forEach(item => pet.remove(item.id));
    };
    const { signal } = pet.controller;
    window.addEventListener('offline', offline, { signal });
    window.addEventListener('online', online, { signal });
    if (!navigator.onLine) offline();
    return () => {
        messenger = undefined;
        pet.destroy();
    };
}

export function setPetTheme(theme) {
    if (messenger) messenger.container.dataset.theme = theme;
}

export function notifyChat(message, type, conversationId) {
    messenger?.show(message, type, conversationId);
}
