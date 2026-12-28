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

## Remaining costs

The sign-in entry includes React and Supabase. A broad manual dependency split pulled React's server renderer into startup. A narrower split added requests. Both experiments were discarded. The large presentation, diagram and video modules still trigger Vite size warnings. They stay outside the measured home path. Measure first use of those editors on representative phones before changing their loading strategy.
