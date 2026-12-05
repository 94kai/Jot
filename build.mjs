import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const [bundle, shell, styles, historyStyles, trashStyles] = await Promise.all([
  build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: ['src/app.js'],
    bundle: true,
    minify: true,
    format: 'iife',
    write: false,
    target: 'es2022',
  }),
  readFile(new URL('src/shell.html', root), 'utf8'),
  readFile(new URL('src/writer.css', root), 'utf8'),
  readFile(new URL('src/history.css', root), 'utf8'),
  readFile(new URL('src/trash.css', root), 'utf8'),
]);
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, () => '<\\/script');
await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/index.html', root), `${shell}<style>${styles}\n${historyStyles}\n${trashStyles}</style><script>${script}</script></html>`);
