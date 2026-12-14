// 在开发机构建，产物直接发到 NAS 的运行目录：NAS 上不保留仓库和 node_modules。
// 页面是 build.mjs 生成的两个单文件 HTML；服务端用 esbuild 打成一个 service/server.mjs。
import { build } from 'esbuild';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { watch } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./', import.meta.url));
const stage = join(root, '.deploy');
const nas = { host: 'xuekai@xuekai.top', port: '1994', dir: '/home/xuekai/project/jot', app: 'jot' };
const ctl = join(homedir(), '.ssh', `cm-nas-${nas.host.replace(/[^A-Za-z0-9._-]/g, '_')}-${nas.port}`);

const run = (cmd, args, options = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 失败（${r.status ?? r.signal}）`);
};

const files = [
  ['dist/index.html', 'dist/index.html'],
  ['dist/share.html', 'dist/share.html'],
  ['service/icon.svg', 'service/icon.svg'],
  ['service/icon-192.png', 'service/icon-192.png'],
  ['service/icon-512.png', 'service/icon-512.png'],
  ['service/worker.js', 'service/worker.js'],
];

const readme = [
  '# Jot 运行目录',
  '',
  '这个目录放的是发布产物，不是仓库，别在这里改代码。',
  '',
  '- `dist/index.html`、`dist/share.html`：构建出的两个页面，JS/CSS 已内联；',
  '- `service/server.mjs`：服务端连同依赖（ws、lunar-javascript）打成的单文件；',
  '- `service/` 里其余文件：Service Worker 和图标。',
  '',
  '数据在 NAS 的 `/vol1/1000/internal/JotData`（启动脚本用 `JOT_DATA` 指过去），笔记、图片、Token 都在那里；',
  '备份时拷 JotData，不要拷这里。',
  '',
  '这个目录由开发机上的 Jot 仓库发布生成，发布在那边执行：',
  '',
  '```sh',
  'npm run deploy        # 构建 + rsync 到这里 + pm2 restart jot',
  'npm run deploy:watch  # 保存源码后自动发布',
  '```',
  '',
  '排障：',
  '',
  '```sh',
  'pm2 restart jot && pm2 logs jot',
  "curl -s -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:4173/app",
  '```',
  '',
  '启动脚本 `/home/xuekai/.local/bin/jot-start.sh`，监听 `127.0.0.1:4173`；',
  '对外由 Lucky 在 8888 端口终结 TLS（`*.xuekai.top` 证书）。',
  '',
].join('\n');

async function prepare() {
  await rm(stage, { recursive: true, force: true });
  await mkdir(join(stage, 'dist'), { recursive: true });
  await mkdir(join(stage, 'service'), { recursive: true });
  const server = await build({
    absWorkingDir: root,
    entryPoints: ['service/server.mjs'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    external: ['bufferutil', 'utf-8-validate'],
    // CJS 依赖（ws）在 ESM 产物里要 require 内置模块，用 createRequire 补上
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: 'warning',
  });
  await writeFile(join(stage, 'service/server.mjs'), server.outputFiles[0].text);
  for (const [from, to] of files) await copyFile(join(root, from), join(stage, to));
  await writeFile(join(stage, 'README.md'), readme);
}

function publish() {
  run('nas.sh', [`mkdir -p ${nas.dir}`]);
  run('rsync', [
    '-az', '--delete',
    '-e', `ssh -p ${nas.port} -o ControlPath=${ctl} -o StrictHostKeyChecking=accept-new`,
    `${stage}/`,
    `${nas.host}:${nas.dir}/`,
  ]);
  run('nas.sh', [`pm2 restart ${nas.app} >/dev/null && sleep 1 && curl -s -o /dev/null -w "  线上 /app → HTTP %{http_code}" http://127.0.0.1:4173/app; echo`]);
}

async function deploy() {
  run('node', ['build.mjs'], { cwd: root });
  await prepare();
  publish();
}

const stamp = () => new Date().toTimeString().slice(0, 8);

await deploy().catch(e => { console.error(`部署失败：${e.message}`); process.exitCode = 1; });

if (process.argv.includes('--watch')) {
  console.log(`\n${stamp()} 监听 src/ service/ shared/，保存后自动部署（Ctrl-C 退出）`);
  let timer = null, busy = false, pending = false;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (busy) { pending = true; return; }
      busy = true;
      do {
        pending = false;
        console.log(`\n${stamp()} 检测到改动`);
        try { await deploy(); } catch (e) { console.error(`部署失败：${e.message}`); }
      } while (pending);
      busy = false;
      console.log(`${stamp()} 已发布`);
    }, 600);
  };
  for (const dir of ['src', 'service', 'shared']) watch(join(root, dir), { recursive: true }, trigger);
  await new Promise(() => {});
}
