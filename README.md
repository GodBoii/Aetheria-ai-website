# Aetheria AI (AI-OS)

Aetheria AI is a comprehensive **AI-Operating System (AI-OS)** designed to act as an intelligent, proactive assistant capable of executing complex tasks across web and mobile platforms. It integrates real-time chat, multi-modal capabilities (text, image, audio, video), and autonomous tool usage (browser automation, sandboxed code execution, GitHub integration) into a unified Progressive Web App (PWA) and mobile application.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.11+-blue.svg)
![JavaScript](https://img.shields.io/badge/javascript-ES6+-yellow.svg)
![Docker](https://img.shields.io/badge/docker-enabled-blue.svg)

---

## 📖 Table of Contents
- [System Architecture](#-system-architecture)
- [Key Features](#-key-features)
- [Component Breakdown](#-component-breakdown)
- [Execution Flow](#-execution-flow)
- [Prerequisites & Setup](#-prerequisites--setup)
- [Environment Configuration](#-environment-configuration)
- [Running the Application](#-running-the-application)
- [Deployment](#-deployment)
- [Code Quality & Review](#-code-quality--review)
- [Design Principles](#-design-principles)
- [Limitations & Roadmap](#-limitations--roadmap)

---

## 🏗 System Architecture

Aetheria AI utilizes a modern, event-driven microservices architecture anchored by a Flask backend and a lightweight Vanilla JavaScript frontend.

### High-Level Overview
1.  **Frontend (Client)**: A responsive PWA/Mobile app built with Vanilla JS, HTML5, and CSS3. It communicates with the backend via **WebSockets (Socket.IO)** for real-time interaction and **REST APIs** for static data/integrations. Wrapped with **Capacitor** for native Android/iOS deployment.
2.  **Backend (Server)**: A Python Flask application serving as the central orchestrator. It manages authentication, session state, and dispatches AI tasks.
3.  **Task Execution Engine**:
    *   **Agent Runner**: Orchestrates AI agents (powered by **Agno/Phidata**) to plan and execute tasks.
    *   **Celery & Redis**: Handles background task queues and inter-service messaging.
    *   **Sandbox**: An isolated environment (Docker/Google Cloud) where the AI safely executes code.
4.  **Persistence & Auth**: **Supabase** (PostgreSQL) is used for user authentication, database storage (chat history, user context), and file storage.

---

## 🌟 Key Features

*   **Real-Time IA Streaming**: Instant responses streamed token-by-token via Socket.IO.
*   **Multi-Modal Input**: Supports text, voice (audio), images, video, and general file uploads.
*   **Autonomous Tool Use**:
    *   **Web Browsing**: The AI can browse the web to gather info (migrating to server-side Playwright).
    *   **Sandboxed Code Execution**: Safely writes and runs code (Python/Shell) in isolated containers.
    *   **GitHub Integration**: Can read/write to repositories.
    *   **Google Drive/Email**: Access to user documents and mail.
*   **Memory & Context**: Persists user context ("Agno Memories") to provide personalized assistance over time.
*   **Cross-Platform**: Works as a web app, PWA, and native Android/iOS app.

---

## 🧩 Component Breakdown

### 1. Frontend (`/js`, `/css`, `*.html`)
*   **`aios.js`**: Central controller for the UI, handling initialization, theme management, and module coordination.
*   **`socket-service.js`**: Manages the bidirectional WebSocket connection. Handles events like `send_message`, `response`, `agent_step`.
*   **`connection-manager.js`**: Handles session persistence and recovery.
*   **`auth-service.js` & `supabase-client.js`**: Wrappers for Supabase Auth.
*   **Mobile Wrapper**: `@capacitor/*` libraries provide native device bridges.

### 2. Backend (`/python-backend`)
*   **`app.py` & `factory.py`**: Application entry point. Initializes Flask, SocketIO, and extensions (OAuth, Redis).
*   **`sockets.py`**: The WebSocket event gateway. Receives client messages, authenticates users, and spawns agent tasks.
*   **`agent_runner.py`**: The core AI logic. It instantiates the `Team` or `Agent` (using Agno framework), loads tools, and streams the thought process/response back to the client.
*   **`sandbox_tools.py`**: Provides the interface for the AI to execute code in the remote sandbox environment.
*   **`browser_tools.py`**: Server-side browser automation tools.
*   **`celery_app.py`**: Configuration for asynchronous background workers.

### 3. Infrastructure
*   **Redis**: Acts as the message broker for Celery and the Pub/Sub channel for real-time tool outputs (e.g., sending browser data back to the running agent).
*   **Supabase**:
    *   **Auth**: User management (Email/Password, OAuth).
    *   **Database**: Tables for `agno_sessions` (chat history), `user_integrations`, `request_logs`.
    *   **Storage**: Buckets for detailed media uploads.

---

## 🔄 Execution Flow

1.  **User Action**: User types a message or uploads a file in the UI.
2.  **Dispatch**: `aios.js` captures the input and emits a `send_message` event via Socket.IO.
3.  **Reception**: `sockets.py` verifies the JWT token with Supabase and creates a session record.
4.  **Agent Spawn**: An async Greenlet (via `eventlet`) is spawned calling `run_agent_and_stream`.
5.  **Processing**:
    *   `agent_runner.py` initializes the AI Agent with specific tools (Sandbox, Browser, etc.).
    *   The Agent analyzes the request and may decide to call a tool.
    *   **Tool Execution**: If a tool is called (e.g., `execute_python`), the backend contacts the specialized service (e.g., Sandbox Manager) and awaits the result.
6.  **Streaming Response**: The Agent's reasoning and final answer are streamed back to the frontend in chunks via `socketio.emit`.
7.  **Rendering**: The frontend parses the stream; markdown is rendered to HTML, and tool outputs are displayed in the "Agent Activity" logs.

---

## 🛠 Prerequisites & Setup

### Requirements
*   **Python**: 3.11+
*   **Node.js**: 18+ (for frontend tooling/mobile build)
*   **Docker**: For running Redis and local backend services.
*   **Supabase Project**: You need a hosted Supabase project.

### Installation

1.  **Clone the Repository**
    ```bash
    git clone https://github.com/YourOrg/Aetheria-AI.git
    cd Aetheria-AI
    ```

2.  **Backend Setup**
    ```bash
    cd python-backend
    python -m venv venv
    # Windows
    venv\Scripts\activate
    # Linux/Mac
    source venv/bin/activate
    
    pip install -r requirements.txt
    ```

3.  **frontend Setup**
    ```bash
    npm install
    ```

---

## ⚙ Environment Configuration

Create a `.env` file in `python-backend/`.

**Core Configuration:**
```env
FLASK_SECRET_KEY=your_random_secret_string
# Database & Auth
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

# Infrastructure
REDIS_URL=redis://localhost:6379/0

# LLM Provider (Example: OpenAI)
OPENAI_API_KEY=sk-...
```

**Tool integrations (Optional but recommended):**
```env
# Sandbox
SANDBOX_API_URL=https://your-sandbox-manager-url

# OAuth Providers
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# Browser Automation
HEADLESS=true
```

---

## 🚀 Running the Application

### Local Development (Hybrid)

1.  **Start Redis**:
    ```bash
    docker run -p 6379:6379 redis:7.2-alpine
    ```

2.  **Start Backend**:
    ```bash
    cd python-backend
    # Activate venv first!
    python app.py
    ```
    *Runs on http://localhost:8765*

3.  **Start Frontend**:
    ```bash
    npm start
    ```
    *Runs on http://127.0.0.1:3000*

### Docker (Full Stack)
The project includes a `docker-compose.yml` for orchestrating the Web, Redis, and Flower services.
```bash
docker-compose up --build
```

### Mobile Build (Android)
See `ANDROID_BUILD_GUIDE.md` for detailed instructions.
```bash
npm run cap:sync
npx cap open android
```

---

## ☁ Deployment

*   **Frontend**: Static hosting (Vercel, Netlify, or AWS S3).
*   **Backend**: Container service (Railway, Render, or AWS ECS). Requires persistent connection support (WebSockets).
*   **Sandbox**: Must be deployed on a platform allowing Docker-in-Docker or extensive isolation (e.g., dedicated VM or specialized Google Cloud Run instance).

---

## 🔍 Code Quality & Review

This project uses **CodeRabbit AI** for automated code review and quality assurance.

### Features
- **Full Repository Analysis**: Reviews entire codebase, not just changed files
- **Multi-Language Support**: Python, JavaScript, HTML, CSS
- **Security Scanning**: Detects vulnerabilities and hardcoded secrets
- **Performance Analysis**: Mobile optimization and PWA compliance
- **Automated PR Reviews**: Integrated with GitHub pull requests

### Usage
1. **Automatic Reviews**: All PRs trigger comprehensive analysis
2. **Manual Trigger**: Add `@coderabbitai full review` to any PR comment
3. **Configuration**: See `.coderabbitrc.yaml` for detailed settings
4. **Documentation**: Complete setup guide in `CODERABOT_SETUP.md`

### Quick Commands
```bash
# Trigger full repository review
@coderabbitai full review

# Get summary of findings
@coderabbitai summary

# Focus on specific files
@coderabbitai review files:python-backend/api.py,js/chat.js
```

---

## 🎨 Design Principles
1.  **Aesthetics First**: "Neo-Brutalist" design language — bold geometry, high contrast, and vivid accents to wow users.
2.  **Responsiveness**: Mobile-first approach ensuring seamless experience across all devices.
3.  **Transparency**: All AI actions (tool usage, reasoning) are visible to the user, building trust.

---

## ⚠️ Limitations & Roadmap

### Current Limitations
*   **Sandbox Deployment**: The `sandbox-manager` is a separate, complex component that is not fully containerized in the main `docker-compose` setup due to security requirement (Docker socket access).
*   **Mobile Browser Automation**: Client-side browser automation is limited on mobile; migration to server-side Playwright is in progress.
*   **Single Region**: Currently optimized for a single deployment region; latency may vary globally.

### Future Improvements
*   [ ] Complete server-side browser migration (remove legacy Electron dependencies).
*   [ ] Implement voice output (TTS) for full voice conversation.
*   [ ] Add "Team" agents for parallel task execution.
*   [ ] Offline local-LLM support for edge devices.

---

## 📚 Additional Documentation

- **[CodeRabbit Setup Guide](CODERABOT_SETUP.md)** - Complete AI code review configuration
- **[Android Build Guide](IOS_BUILD_GUIDE.md)** - Mobile deployment instructions
- **[Docker Configuration](DOCKER.md)** - Container setup and deployment
- **[Supabase Configuration](PWA_SUPABASE_CONFIGURATION.md)** - Database and auth setup

## Desktop and mobile parity for the website

### Analysis

The website has one responsive browser app. Vercel builds the root HTML, `css/`, `js/`, and `assets/` into `dist/`. The `desktop-ui/` and `mobile-ui/` directories are reference snapshots outside that build. Update the root app so desktop browsers, phone browsers, and installed PWAs receive the same behavior.

Desktop `AI-OS` at `84aafab` and mobile `Aetheria ai mobile` at `12302a7` both use a constellation on the authentication screen and updated Google and plugin branding. Desktop leads on the Account settings menu, composer plugins, and workspace organization. Mobile leads on recent-chat navigation, attachments, touch layouts, and run lifecycle in the background. The website already has web implementations of auth, chat, plan review, agent questions, file vault, usage, scheduled tasks, PDF export, and design preview. Each update should preserve those entry points and apply only the reference differences.

The platform boundary matters most for sign-in, voice, files, and long runs. Desktop calls Electron bridges and mobile calls Capacitor or device services. The web app uses Supabase PKCE, Socket.IO, authenticated backend requests, and browser capabilities. Copying a native controller could break browser sign-in or make a control appear functional without a compatible service. For changes that depend on the backend, confirm the event or endpoint and persisted-data behavior before exposing the control.

### Implementation sequence

Each row is one work item. Compare the live website state with the relevant reference, identify the behavior the website already owns, make the smallest complete change, and verify it at desktop and phone widths before moving down the list. For a feature with multiple controls, complete and test each control individually. Use the default website branch and one changed file per commit.

| Order | Component | Implementation and acceptance check |
| --- | --- | --- |
| 1 | Google sign-in button | Use the current four-color Google mark and label treatment. Verify keyboard activation, pending state, responsive sizing, and that the web SDK still sends the existing Google PKCE request. |
| 2 | Auth constellation | Port the star and orbit into the desktop split and mobile stack. Verify the static fallback, reduced motion, and the auth-only startup path. |
| 3 | Auth form | Compare sign-in and signup fields and their loading, error, and confirmation states. Adapt the form layout and check email, password, and Google sign-in. |
| 4 | Workspace shell and home | Compare the desktop sidebar, mobile navigation, recent rows, shortcuts, and composer placement. Update one surface at a time and verify narrow-height layouts, resize, touch, and keyboard navigation. |
| 5 | Account navigation | Bring over the grouped Settings dropdown and Account panel order. Check nested panels, focus, scroll, keyboard dismissal, and theme changes. |
| 6 | Account plugin catalog | Match provider names, brand marks, and connected states. Map each provider to an authenticated web endpoint and verify connect, refresh, and disconnect individually. |
| 7 | Composer plugins | Apply shared provider branding and terminology, show eligible connected plugins, and verify menu positioning and request payloads on desktop and phone. |
| 8 | Composer mode controls | Compare attach, plan, Ultra Think, search, image, and voice actions individually. Verify each control's availability, accessibility, and outgoing request before moving to the next. |
| 9 | Attachments and context | Adapt mobile attachment cards and preview/removal first. Then check sent-message cards, context viewing, deduplication, and reopened conversations. |
| 10 | Recent chats and conversation history | Bring over mobile row states and navigation, then compare desktop history previews. Verify rename, reopen, back to welcome, and stale-response handling. |
| 11 | Streaming and conversation reading | Compare scroll anchoring, message rendering, agent activity, and search previews individually. Verify follow-up turns, long responses, and manual scroll during streaming. |
| 12 | Stop, reconnect, and background runs | Compare the mobile run lifecycle with the web socket and background manager. Verify cancellation acknowledgement, retry, reconnect, and late events for a previous run. |
| 13 | Plan review and agent questions | Exercise existing generate, edit, approve, cancel, and resume paths against the current contracts. Bring over missing UI states one at a time. |
| 14 | Image generation and artifacts | Confirm the web contracts for generated media, browser previews, and artifact actions. Verify each artifact's loading, failure, preview, and download states. |
| 15 | Files, projects, and deployments | Compare cloud vault, workspace tree and previews, Design preview, GitHub, checkpoint and transfer workflows, then deployment status. Verify browser permissions, account scope, and existing projects before exposing each action. |
| 16 | Account data and scheduled tasks | Compare memories, usage, notifications, subscription, and task schedules as independent panels. Verify empty data, errors, and existing records for each. |
| 17 | Voice, notifications, and native entry points | Map supported voice, background alerts, sharing, and install actions to browser capabilities. Check microphone permission and PWA event handling. Electron shortcuts, OS computer control, biometric unlock, widgets, Mindspace, and OEM Live Alerts require the corresponding native app. |
| 18 | Production build and PWA | Verify the Vercel output, first load, cache updates, and the desktop and mobile browser journeys end to end. |

### Rollout status

The Google button and constellation are complete. The button uses the mobile mark at the desktop reference's 24 px badge size. The constellation loads on the signed-out screen, uses a static fallback when needed, and keeps its animation to four seconds.

The Account window now uses a desktop split layout and a phone dropdown with the identity card first. The composer floats in the welcome screen and docks when a conversation starts. Past chats use dated rows, a desktop history sidebar, a phone sheet, and a reader that preserves the draft and live conversation. The auth form, provider catalog parity, and the rest of the workspace rollout are pending.
