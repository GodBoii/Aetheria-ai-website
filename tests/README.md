# Frontend performance audit

Baseline `234796a` and optimized build `5860b69` were measured locally in Chrome with Vite production output, fixture accounts, reduced motion and a fresh browser context. The tests replace backend and authentication responses. Real network latency, model response times and deployed CDN behavior remain unmeasured.

| Measurement | Baseline | Optimized |
| --- | ---: | ---: |
| JavaScript requests through returning-user home | 5 | 4 |
| JavaScript bytes before compression | 984,759 | 802,000 |
| Sum of independently gzipped scripts | 298,269 B | 243,373 B |
| Signed-in home chunk, uncompressed | 515.85 kB | 349.15 kB |
| Median Chrome script time per 26 typed characters, 100 turns | 130.5 ms | 26 ms |
| Initial WebGL draw calls on the stationary sign-in canvas | 4 | 2 |

The typing benchmark uses four consecutive passes over the alphabet. Chrome DevTools Protocol reported 134, 127, 140 and 103 ms before, then 28, 24, 24 and 32 ms after, rounded to milliseconds. This measures JavaScript execution during typing. It excludes layout, paint and network time. Machine load affects these short samples. The 1440 × 900 home screenshots matched byte for byte.

## Implementation plan and outcome

1. **Trace the production imports.** The composer imported the structured preview renderer for file type detection. Load the renderer on demand and retain the source view if loading fails. Opening the first structured file can now require an extra request. Conversation code still loads when the user begins composing. See [web.dev on code splitting](https://web.dev/articles/reduce-javascript-payloads-with-code-splitting).
2. **Isolate transcript rendering.** The stream already batches updates per animation frame and the Markdown parser skips identical text. Reuse whole unchanged turns, stabilize shared reply actions and read the current transcript when export begins. Retry, visibility, active media and theme changes still reach the affected turns. See [React on memoization](https://react.dev/reference/react/memo).
3. **Remove the setup waterfall.** Start the authenticated setup request alongside its parser. Require both completed setup and accepted terms before opening home. Send incomplete accounts and failed checks to onboarding, with retry available. Abort on account change.
4. **Improve repeat loads.** Apply a year of immutable browser caching only to fingerprinted Vite output. Keep the document and service worker revalidating. Stream runtime cache misses while the service worker saves a clone. Bypass range requests and keep authenticated traffic out of this cache. See [MDN on Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control).
5. **Reduce startup rendering work.** Preload the Latin Outfit font and ignore duplicate canvas geometry notifications. Preserve the existing density controls, reduced motion behavior, WebGL recovery and 2D fallback.
6. **Protect the gains.** Check the production home payload against a 265,000-byte gzip budget, verify one setup request, exercise typing in a long thread and reload offline. Keep timing diagnostic to avoid machine-dependent test failures.

## Reproduce

Run `npm run build` and `npm test`. For production checks start `npm run preview -- --port 4173 --strictPort` and run the following in another PowerShell session with Chrome installed.

```powershell
$env:TEST_BROWSER_CHANNEL = 'chrome'
$env:TEST_DESKTOP_FLOW_URL = 'http://127.0.0.1:4173'
node --test --test-name-pattern="performance audit|automatic updates wait" tests/desktop-flow.test.cjs
```

## Editor follow-up

The follow-up compares `d37cf4e` with `750a977`. The video editor's first open went from 665,103 to 513,636 uncompressed JavaScript bytes, a 22.8% reduction. The two initial scripts contain the editing UI and media reader. Encoding adds 149,258 bytes when needed. The first edit, Output panel or export control can start loading the encoder early unless the browser requests data saving. Motion analysis and camera synchronization load independently. Opening an editor and immediately going offline can leave an unused tool unavailable until reconnection.

Changing only the session loading text in a second build kept identical filenames for video editing, video export, PowerPoint preview, the PowerPoint editor, Mermaid, ELK and PDF.js. Previously the app entry hash propagated into the editor imports. Two small shared scripts now load alongside the entry. The returning-user home check measured six scripts and 243,946 gzip bytes, up 573 bytes from the earlier four-script build. The deployed scripts returned a one-year immutable cache policy.

PowerPoint downloads the document and renderer concurrently, schedules slide conversions across animation frames and drops queued slides outside the preview margin. The library still ships about 1.04 MB of preview code and another 1.63 MB on edit. A trial second minifier saved less than 1% gzip on each and was discarded. Vite still warns about large lazy modules. The diagram renderer now waits for nearby content. A 50-turn restored conversation test verifies no Mermaid request until scrolling toward the diagram.

### Browser observations

One Chrome run against [the deployed site](https://www.aetheriaai.website/) used a 1440 × 900 desktop and a 390 × 844 touch viewport with 4× CPU throttling. The public sign-in measurements used fresh and warm browser contexts with service workers enabled. The editor checks loaded deployed scripts with service workers blocked and intercepted authentication, account APIs, sockets and files. They used a six-slide presentation and a short WebM fixture. The measurements exclude real account latency and physical device effects.

| Deployed interaction | Desktop | Emulated phone |
| --- | ---: | ---: |
| Sign-in largest contentful paint, cold / warm | 996 / 140 ms | 520 / 216 ms |
| Open presentation to first decoded slide | 583 ms | 663 ms |
| Edit to ready PowerPoint controls | 868 ms | 1,191 ms |
| Open video editor to preview | 873 ms | 680 ms |
| Immediate video export to download event | 494 ms | 1,018 ms |

Both sign-in views recorded zero layout shift and zero JavaScript transfer on warm reload. The original live mobile check found that the unanswered analytics banner intercepted Compose tools. The follow-up verified that a user could reach both editors without choosing an analytics preference. Account still opens the settings dialog.

One local paired production run used 60 ms latency and a 1 MB/s download cap. Desktop video opening changed from 367 to 361 ms and phone opening from 1,043 to 1,105 ms. Phone presentation preview changed from 1,088 to 968 ms and editing from 1,732 to 2,046 ms. Immediate export without prior editing added 114 ms on desktop and 159 ms on the phone. Other runs varied substantially. Use the byte budget as the repeatable performance check. These timings do not establish a general speedup.

Run the production checks above with the expanded pattern below to exercise the editors and mobile access.

```powershell
node --test --test-name-pattern="performance audit|layered export|Video editor shares|Creation Workspace adds|PowerPoint|preview zoom|generated markup|conversation and response PDF|analytics preferences: unanswered|automatic updates wait" tests/desktop-flow.test.cjs
```
