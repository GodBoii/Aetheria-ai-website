# Aetheria AI

Aetheria AI is a web workspace for chatting with an AI assistant, researching the web, creating files and presentations, scheduling recurring work, and building and deploying static websites. The web app runs in desktop and mobile browsers and can be installed as a Progressive Web App (PWA). It uses the shared Aetheria backend that also serves the separate desktop and mobile apps.

Start in the chat composer to ask a question, attach files, or pick a presentation template. Open **Chats** to revisit a conversation, **Tasks** to schedule work, **Coder Workspace** to work on a project, or **Profile** to manage your account, files, memory, and connected services.

## What you can do

### Chat, research, and planning

- Ask questions, summarize documents, or research a topic with **Web search**. Enable **Cloud browser** when the assistant needs to navigate public pages, read content, or interact with a web form.
- Attach supported documents, images, audio, video, and text or code files. The web composer accepts up to 20 attachments, with a 100 MB per-file limit and a 4 MB limit for inline text files. Use the standard chat mode for video attachments.
- Use the browser's voice dictation or the smart microphone to turn speech into a draft prompt. Browser support, microphone permission, and the selected transcription service determine availability.
- Turn on **Plan** to review and edit a proposed plan before execution. Select **Ultra Think** for more reasoning on a complex request. Where supported, the assistant can pause and ask questions before continuing.
- Follow streamed answers and tool activity, stop a response, and retry a failed turn when offered. **Running chats** lets you return to active conversations and pending questions. In **Chats**, search, reopen, continue, rename, or delete saved conversations.
- Copy or share a response, export a conversation as a PDF, and use **Content** to find attachments and generated artifacts. The web reader can display Markdown, code, Mermaid diagrams, and supported file previews.

### Images, videos, and presentations

- Generate an image or a video from a prompt on a backend with the relevant provider configured. Supply reference media when supported and open the result in the conversation.
- Pick or preview one of nine presentation templates on the home screen, or describe the deck you want in chat. Start with a topic, an outline, or source files. Ask for revisions, preview the slides, and download the editable PowerPoint file.
- Use **Profile → Files** as an account file vault. Upload, search, filter, preview, download, or delete files there. Conversation content is also accessible from the chat where it was attached or generated.

### Scheduled tasks

Open **Tasks** to create and track personal to-dos or schedule the assistant to run a prompt. Add a priority, tags, and a deadline, and choose which tools the scheduled run may use. Supported tools include web search, the browser, Gmail, Drive, Sheets, and GitHub.

Schedule a one-time run, repeat daily, on weekdays, weekly, or monthly, or set a custom interval in hours, days, or weeks. The editor records the browser's time zone with the schedule. Open a finished task to read and download its AI output. The backend executes scheduled runs, so the website can be closed while a task runs.

### Coder Workspace and website publishing

1. Open **Coder Workspace** and start a project chat, select a local folder, clone a GitHub repository and optional branch, open a recent project, or reopen an existing deployment.
2. Browse and preview project files, edit supported text files in the cloud workspace, and ask the coding assistant to change files or run commands and tests in the sandbox. In an HTML design preview, select elements and describe the changes you want. Use **Local** to browse the files you selected on your device. Choose **Copy to Cloud** when you want the assistant to work on the uploaded copy.
3. Open **GitHub** in the workspace to inspect the cloned repository's changes, history, and current branch or commit. Use **Save cloud checkpoint** when you want a saved copy you can reopen later. Start a new chat in the same project to continue with a fresh conversation.
4. Open deployment review to preview a static site, run **Check Site**, or **Download ZIP** to get the files selected for publishing. For a framework project, build it first and select the exported static folder. The built-in host serves static files.
5. Publish the site or deploy an update. When updating an existing site, compare the candidate files with the live deployment. **Profile → Deployments** lists versions and live URLs and lets you reopen a deployment in Coder Workspace.

### Account and preferences

- Sign in with email and password or Google. First-time setup covers goals, the starting workspace, response style, browser preferences, terms, and plan selection.
- Open **Profile → Account** to see token usage and plan details. The product offers Core, Pro, and Elite plans. Paid checkout and subscription management use Razorpay when billing is configured.
- Change your starting workspace and response style under **Personalization**. Browser settings cover theme, animation, app updates, and notification preferences. Browser and OS permissions affect which notifications the web app can show.
- Enable or disable memory in the composer. Under **Memory**, review, add, edit, or delete saved context. Under **Support**, report an issue or submit a suggestion.
- Use the **Computer Workspace** shortcut to get the separate desktop app for screen, keyboard, mouse, and application control. The website provides cloud browser and cloud coding tools.

### Connected services

Open **Profile → Plugins** to connect or disconnect services. Connection management and per-chat tool controls are separate. The available actions depend on the account's authorization, the controls exposed by the client, and which toolkits the backend enables.

| Connection | What it enables |
| --- | --- |
| Google | Work with Gmail, Drive, and Sheets using the authorized Google account. |
| GitHub | Work with repositories through the integration and clone projects into Coder Workspace. |
| Vercel | Work with projects and deployments in the connected Vercel account. Aetheria's built-in static hosting has its own deployment flow. |
| Supabase | Work with the connected Supabase account and projects through assistant tools. Aetheria also uses Supabase for its own sign-in and storage. |
| Telegram | Link a chat and send a test message. A compatible backend can send supported messages and files to the linked chat. |
| Composio | Authorize WhatsApp, Facebook, Instagram, YouTube, Slack, Microsoft PowerPoint, OneDrive, Linear, Discord, Reddit, and LinkedIn when the corresponding toolkit is configured. |

## Run the website locally

Use Node.js 24 and npm. From the repository root:

```sh
npm ci
npm start
```

Open `http://127.0.0.1:3000`. The checked-in public configuration points at Aetheria's hosted services by default, so an ordinary sign-in or chat from the local website uses those services. To use a separate environment, set these variables in the shell before starting or building:

| Public variable | Value |
| --- | --- |
| `SUPABASE_URL` | HTTPS URL for the Supabase project, ending in `.supabase.co`. |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key. `SUPABASE_ANON_KEY` can supply the matching legacy anon key. |
| `BACKEND_PUBLIC_URL` | HTTPS origin for the Flask HTTP and Socket.IO services. To use a local backend with the website, expose it through an HTTPS endpoint. |

The npm lifecycle scripts write these public values to [`src/runtime-config.ts`](src/runtime-config.ts). Keep service-role keys and database credentials on the server. For Google sign-in, allow your website's origin in Supabase Auth's redirect settings.

```sh
npx playwright install chromium
npm test
npm run build
npm run preview
```

`npm test` runs the runtime-config and browser flow suites. The browser tests stub authentication and API responses. `npm run build` runs TypeScript checking and writes the static site and PWA files to `dist/`. The standalone type check is `npm run typecheck`.

## How the system fits together

| Component | Responsibility |
| --- | --- |
| [`src/`](src/) | React and TypeScript client built with Vite. Owns sign-in, onboarding, the home screen, chat and history, Tasks, Coder Workspace, and Account. |
| [`manifest.json`](manifest.json), [`sw.js`](sw.js), [`scripts/build.js`](scripts/build.js) | PWA installation, service worker and update behavior, and copying runtime assets into the build. |
| [`python-backend/`](python-backend/) | Shared Flask and Socket.IO API. Agno runs the assistant and specialist agents, coordinates tools, and streams answers and progress. |
| Supabase, PostgreSQL, and Redis | Supabase Auth issues sign-in tokens. PostgreSQL stores application records and conversation state. Redis supports real-time coordination and run tracking. |
| Scheduler | The shared backend starts a task poller when Flask starts. The current scheduler claims due tasks in PostgreSQL, runs the assistant, saves the output, and calculates the next run. Celery and Flower are present in the deployment configuration for queue infrastructure and monitoring. |
| [`sandbox_manager/`](sandbox_manager/) | FastAPI service for the Docker execution environment used by cloud coding. Server-side web browsing uses Playwright and Chromium. The presentation renderer uses Node.js, PptxGenJS, and Chromium for slide previews. |
| File and media storage | R2 supports workspace persistence and published site files. The account vault uses a backend filesystem path. Depending on the backend revision, signed chat uploads use Supabase Storage or backend-managed media storage. |
| [`convex/`](convex/) | Usage records and subscription snapshots. Razorpay handles paid subscription checkout and webhooks. |

A chat starts with a Supabase-authenticated API and Socket.IO connection. The browser uploads supported non-text attachments through signed URLs, then submits the turn. Flask routes the request to the relevant agent and streams the answer, progress, and requested inputs back to the client. History and active-run views let the browser recover a conversation after leaving the page or reconnecting.

## Deploy

### Website

Deploy [`vercel.json`](vercel.json) with the three public settings above. Vercel runs `npm run build` and serves `dist/`. Configure the site's HTTPS origin in Supabase Auth and the API's allowed origins. The backend must support Socket.IO connections from that origin. Static assets and the PWA service worker are included in the build.

### Shared backend

Use the matching shared backend and sandbox-manager revisions for a full self-hosted stack. This website checkout carries a backend snapshot alongside the web client. Frontend features that move with the shared backend, including workspace checkpoints, presentation preview generation, and newer plugins, require a deployment with the matching API, storage schema, and runtime dependencies.

The [Flask entry point](python-backend/app.py) uses port `8765` by default. Install dependencies from [`python-backend/requirements.txt`](python-backend/requirements.txt) with the matching backend's constraint file if referenced. Supply server configuration through the environment or `python-backend/.env`. Use an isolated database and Redis instance for development.

| Feature | Backend configuration |
| --- | --- |
| Core server | `FLASK_SECRET_KEY`, `REDIS_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, and PostgreSQL via `DATABASE_URL` or `DATABASE_POOLER_URL` where supported. Set `FRONTEND_URL`, `BACKEND_PUBLIC_URL`, and any additional `ALLOWED_CORS_ORIGINS` for your deployment. |
| Chat, media, and dictation | `OPENROUTER_API_KEY` for model-backed chat and the configured media or smart-mic tools. `GROQ_API_KEY` enables Groq transcription where that endpoint is used. |
| Browser and coding | Playwright Chromium for server-side browsing. Coder needs a reachable `SANDBOX_API_URL` and, for versions that authenticate service calls, a matching `SANDBOX_SERVICE_TOKEN` on both services. |
| Presentations | Install the Node dependencies for the backend's renderer and make them resolvable from that script. Provide Chromium for slide preview generation. |
| Workspace and site storage | `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Built-in hosting also requires `R2_SITES_BUCKET` and `DEPLOY_DOMAIN`. Mount persistent storage for `USER_FILE_STORAGE_ROOT` and, where used, `MEDIA_STORAGE_ROOT`. |
| Connected services | Configure the relevant OAuth client IDs, secrets, and callback URLs. Composio uses `COMPOSIO_API_KEY` and toolkit-specific configuration and enable flags. Telegram uses its OAuth configuration and a bot token for message delivery. |
| Usage, billing, and feedback | Configure Convex with `CONVEX_URL` and server credentials. Billing uses Razorpay credentials, the Pro and Elite plan IDs, and a webhook secret. The feedback form uses configured SMTP delivery. |

Use [`python-backend/config.py`](python-backend/config.py) for server settings and the feature modules for provider-specific settings. The backend snapshot includes liveness at `/api/healthz`, storage health at `/api/health`, and, on versions that expose it, Redis and storage readiness at `/api/readyz`.

### Checkout and deployment notes

- [`Dockerfile`](Dockerfile) and [`render.yaml`](render.yaml) still specify an Eventlet worker. A backend revision that imports and configures gevent needs a matching gevent deployment command and dependencies. The root image also needs the Node renderer runtime provisioned before it can render presentations. The Render blueprint points to the separate `GodBoii/AI-OS` repository.
- [`docker-compose.yml`](docker-compose.yml) defines the web app, Redis, Flower, and the Docker sandbox manager. Its backend containers read `python-backend/.env`. Within Compose, use `redis://redis:6379/0` for Redis and `http://sandbox-manager:8000` for the sandbox manager. Pair the web and sandbox service revisions before running the stack.
- For the current shared backend test suite, run `python -m pytest python-backend/tests -q` in a checkout with its tests, Python dependencies, and matching sandbox-manager modules. A requirements file that includes `-c constraints.txt` depends on a backend file currently excluded by this website's Git ignore rules.
