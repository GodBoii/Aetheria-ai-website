const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
for (const name of ['pptx', 'pptx-preview', 'pptx-editor']) {
    fs.copyFileSync(path.join(root, 'node_modules', '@office-kit', name, 'LICENSE'),
        path.join(dist, `office-kit-${name}-LICENSE.txt`));
}
const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const staticFiles = [
    'desktop-login.html', 'robots.txt', 'sitemap.xml', 'manifest.json', 'sw.js', '.well-known',
    'assets/icon.png', 'assets/splash-512.png', 'assets/stock1.png', 'assets/stock2_github.png',
    'assets/stock3_rocket.png', 'assets/stock5_sandbox.png',
];
for (const file of staticFiles) {
    const target = path.join(dist, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(root, file), target, { recursive: true });
}

const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
const publicUrls = Array.from(sitemap.matchAll(/<loc>(https:\/\/www\.aetheriaai\.website\/[^<]*)<\/loc>/g), match => match[1]);
if (!publicUrls.length) throw new Error('Missing public sitemap URLs');
fs.writeFileSync(path.join(dist, 'sitemap.txt'), publicUrls.join('\n') + '\n');

const sitemapUrl = 'https://www.aetheriaai.website/sitemap.xml';
const sitemapIndex = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${sitemapUrl}</loc></sitemap>
</sitemapindex>
`;
fs.writeFileSync(path.join(dist, 'sitemap_index.xml'), sitemapIndex);

const assets = fs.readdirSync(path.join(dist, 'assets/react')).sort();
const entryAssets = Array.from(indexHtml.matchAll(/(?:src|href)="(\/assets\/react\/[^"]+)"/g), match => match[1]);
const fonts = assets.filter(name => name.endsWith('.woff2')).map(name => '/assets/react/' + name);
const precache = [...new Set([...entryAssets, ...fonts])];
const workerPath = path.join(dist, 'sw.js');
const worker = fs.readFileSync(workerPath, 'utf8');
const version = crypto.createHash('sha256').update(JSON.stringify({ indexHtml, worker, assets })).digest('hex').slice(0, 16);
if (!/^const CACHE_VERSION = '[^']+';/m.test(worker) || !/^const REACT_ASSETS = \[\];/m.test(worker)) {
    throw new Error('Service worker cache declarations are missing.');
}
fs.writeFileSync(workerPath, worker
    .replace(/^const CACHE_VERSION = '[^']+';/m, "const CACHE_VERSION = 'aetheria-frontend-" + version + "';")
    .replace(/^const REACT_ASSETS = \[\];/m, 'const REACT_ASSETS = ' + JSON.stringify(precache) + ';'));

// Check the actual lazy chunks, including modules loaded only after sign-in.
const found = new Set(['prepare_chat', 'chat_admitting', 'supports_send_ack', 'conversation_title',
    'include_toolkits=true', 'subscription_limit_exceeded', 'enable_composio_slack']);
for (const name of assets.filter(name => name.endsWith('.js'))) {
    const chunk = fs.readFileSync(path.join(dist, 'assets/react', name), 'utf8');
    for (const key of found) if (chunk.includes(key)) found.delete(key);
}
if (found.size) throw new Error('Missing production chat capabilities: ' + [...found].join(', '));
