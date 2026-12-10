import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const options = {
  absWorkingDir: fileURLToPath(root),
  bundle: true,
  minify: true,
  format: 'iife',
  write: false,
  target: 'es2022',
  loader: { '.jsx': 'jsx' },
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
};
const [bundle, shareBundle, shell, shareShell, styles, historyStyles, trashStyles, aiStyles, calendarStyles, shortcutsStyles] = await Promise.all([
  build({ ...options, entryPoints: ['src/app.js'] }),
  build({ ...options, entryPoints: ['src/share.js'] }),
  readFile(new URL('src/shell.html', root), 'utf8'),
  readFile(new URL('src/share.html', root), 'utf8'),
  readFile(new URL('src/writer.css', root), 'utf8'),
  readFile(new URL('src/history.css', root), 'utf8'),
  readFile(new URL('src/trash.css', root), 'utf8'),
  readFile(new URL('src/ai/ai.css', root), 'utf8'),
  readFile(new URL('src/calendar.css', root), 'utf8'),
  readFile(new URL('src/shortcuts.css', root), 'utf8'),
]);
const inline = text => text.replace(/<\/script/gi, () => '<\\/script');
const script = inline(bundle.outputFiles[0].text);
const shareScript = inline(shareBundle.outputFiles[0].text);
const shellStyle = shell.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/index.html', root), `${shell}<style>${styles}\n${historyStyles}\n${trashStyles}\n${aiStyles}\n${calendarStyles}\n${shortcutsStyles}</style><script>${script}</script></html>`);
await writeFile(new URL('dist/share.html', root), `${shareShell}<style>${shellStyle}\n${styles}</style><script>${shareScript}</script></html>`);
