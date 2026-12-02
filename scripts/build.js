const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');

const distDir = path.join(__dirname, '../dist');
const rootDir = path.join(__dirname, '..');

// Vite clears dist and builds the React entry before the workspace files are copied.
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Run the Vite build before copying the workspace.');
}

// Files and directories to copy
const itemsToCopy = [
    'workspace.html',
    'robots.txt',
    'sitemap.xml',
    'manifest.json',
    'sw.js',
    'assets',
    'css',
    'js',
    'aios.html',
    'chat.html',
    'to-do-list.html',
    'test-colors.html',
    'icon.ico',
    '.well-known'
];

function copyRecursiveSync(src, dest) {
    const exists = fs.existsSync(src);
    const stats = exists && fs.statSync(src);
    const isDirectory = exists && stats.isDirectory();

    if (isDirectory) {
        if (!fs.existsSync(dest)) {
            fs.mkdirSync(dest);
        }
        fs.readdirSync(src).forEach(childItemName => {
            copyRecursiveSync(path.join(src, childItemName), path.join(dest, childItemName));
        });
    } else {
        if (exists) {
            fs.copyFileSync(src, dest);
        }
    }
}

itemsToCopy.forEach(item => {
    const srcPath = path.join(rootDir, item);
    const destPath = path.join(distDir, item);
    console.log(`Copying ${item}...`);
    copyRecursiveSync(srcPath, destPath);
});

// Preserve the stylesheet order, but deliver workspace CSS in one request.
const indexPath = path.join(distDir, 'workspace.html');
let indexHtml = fs.readFileSync(indexPath, 'utf8');
const deferredStyle = /<link\b[^>]*data-workspace-href="(css\/[^\"]+)"[^>]*>/g;
const styleTags = Array.from(indexHtml.matchAll(deferredStyle));
if (styleTags.length) {
    const workspaceCss = styleTags.map(match => {
        const filename = match[1].split('?')[0];
        return `/* ${filename} */\n${fs.readFileSync(path.join(distDir, filename), 'utf8')}`;
    }).join('\n');
    fs.writeFileSync(path.join(distDir, 'css/workspace.bundle.css'), workspaceCss);
    let position = 0;
    indexHtml = indexHtml.replace(deferredStyle, () => {
        position += 1;
        return position === styleTags.length ? '<link rel="stylesheet" data-workspace-href="css/workspace.bundle.css" />' : '';
    });
    fs.writeFileSync(indexPath, indexHtml);
}

// Invalidate installed PWA caches for any changed frontend file, including the
// Supabase client itself. Runtime settings alone do not describe the deployed app.
const sourceHash = crypto.createHash('sha256');
function hashFrontend(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
        const filename = path.join(directory, name);
        if (fs.statSync(filename).isDirectory()) hashFrontend(filename);
        else if (/\.(js|css|html)$/.test(name)) {
            sourceHash.update(path.relative(distDir, filename).replace(/\\/g, '/'));
            sourceHash.update(fs.readFileSync(filename));
        }
    }
}
hashFrontend(distDir);
const publicConfigHash = sourceHash.digest('hex').slice(0, 16);
const serviceWorkerPath = path.join(distDir, 'sw.js');
const serviceWorkerSource = fs.readFileSync(serviceWorkerPath, 'utf8');
const versionDeclaration = /^const CACHE_VERSION = '[^']+';/m;
const reactAssetsDeclaration = /^const REACT_ASSETS = \[\];/m;
if (!versionDeclaration.test(serviceWorkerSource) || !reactAssetsDeclaration.test(serviceWorkerSource)) {
    throw new Error('Service worker cache declarations are missing.');
}
const reactAssets = fs.readdirSync(path.join(distDir, 'assets/react'))
    .filter(name => /\.(js|css|woff2)$/.test(name)).sort().map(name => `/assets/react/${name}`);
fs.writeFileSync(serviceWorkerPath,
    serviceWorkerSource
        .replace(versionDeclaration, `const CACHE_VERSION = 'aetheria-frontend-${publicConfigHash}';`)
        .replace(reactAssetsDeclaration, `const REACT_ASSETS = ${JSON.stringify(reactAssets)};`));

console.log('Build complete!');
