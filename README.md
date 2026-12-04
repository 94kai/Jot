# Jot · 小记

给 Mac 和手机用的个人笔记、待办 PWA。正文使用 Markdown，服务端以普通文件保存数据。

## 本地启动

在项目根目录运行（Node.js 22 或以上）：

```sh
npm ci
npm run build
npm start
```

打开 `http://127.0.0.1:4173/app`。首次连接时，从 `data/token` 复制 Token；不要放在 URL 中。旧版迁移后沿用原数据、Token 和访问地址。

## 项目目录

- `src/`：三栏界面、Markdown 编辑器、登录和离线同步。
- `service/`：HTTP 服务、Service Worker 和应用图标。
- `shared/`：前后端共用的分组定义和校验规则。
- `dist/`：`npm run build` 生成的页面，可以重新构建。
- `data/`：笔记、图片、分组和认证 Token。备份时保留整个目录；**不是构建产物，不要删除**。

修改源码后，重新构建并重启服务。直接打开构建出来的 HTML 仅为浏览器本地预览，不会连接或迁移到服务端库。

## 存储与同步

* 文件：每条记录保存在 `data/notes/<id>.md`，文件头是单行 JSON 元数据和版本号，正文是 Markdown。图片保存在同目录的 `assets/`。没有数据库。备份整个数据目录，注意其中的 Token。不要在服务运行时直接改文件而不递增版本。
* 认证：网页使用 HttpOnly 持久 Cookie；程序可以用 `Authorization: Bearer <token>`。`node service/server.mjs --reset-token` 会换发 Token，旧 Cookie 和旧 Token 对后续网络请求均失效。**不远程擦除设备已经缓存的副本**。
* 离线：用固定地址成功登录并等到「离线已就绪」。应用外壳由 Service Worker 缓存，文字与待同步队列在 localStorage，图片在 IndexedDB。页面关闭时不承诺后台上传；重新打开或网络恢复会重试。已保存但未同步的数据仍需保护，清理浏览器存储会丢失本机副本。未缓存过的图片断线时无法读取。同一浏览器配置下目前仅允许一个写入窗口。
* 同步：按条目比较版本；不同条目独立保存，同一条并发修改保留本机冲突副本。空闲时拉取其他设备的改动，不在输入过程中强制重绘。
* 历史版本：同步照常进行，但每条笔记首次被修改时才保留修改前的快照；之后至少间隔 1 分钟，再次修改时才留下一份。同步版本号仍会递增，不等于历史快照数。详情右上角 `··· → 历史版本` 可对比最新已同步版本、复制旧正文或差异，不提供回退。旧规则留下的密集版本默认折叠，可展开，不删除。
* 源码编辑：`··· → 显示 Markdown` 打开当前正文源码，可复制、粘贴和修改；点「保存修改」后回到编辑器，并使用原有同步机制。
* 手机：需要从手机可达的**同一个 HTTPS 地址**访问服务（例如经可信 HTTPS 反向代理，保留 Host，服务端设置 `JOT_HTTPS=1`）。手机访问 `127.0.0.1` 指向手机自己。纯 HTTP 局域网地址不是本项目支持的离线使用方式。未制作 Android APK。
* 配置：`JOT_DATA` 自定义数据目录；`HOST`/`PORT` 自定义监听地址/端口，默认 `127.0.0.1:4173`。单个数据目录仅运行一个服务进程。

### 本机部署（10.37.64.126）

systemd 单元 `/etc/systemd/system/jot.service`：以 `xuekai.xk` 运行，`HOST=0.0.0.0 PORT=4173`，开机自启、异常自动重启。服务端直连 TLS，复用 `~/tls/10.37.64.126.pem`（mkcert 签发的 .126 证书），因此 `JOT_TLS_CERT`/`JOT_TLS_KEY` 指向它并设 `JOT_HTTPS=1`（Cookie 带 `Secure`）。

```sh
sudo systemctl restart jot && sudo journalctl -u jot -f
```

访问 `https://10.37.64.126:4173/app`。**必须是 HTTPS**：应用依赖 Web Locks 与 Service Worker，纯 HTTP + 局域网 IP 不是安全上下文，页面会因为缺少 `navigator.locks` 白屏。手机端需先信任 mkcert 根证书。

### API（初版）

`GET /api/items` 列出条目（含正文与 `rev`）；`PUT /api/items/<id>` 传完整记录及读取时的 `rev`，创建时传 `rev: 0`，成功返回新版本，冲突返回 409 和远端记录。`PUT`/`GET /api/assets/<uuid>.<扩展>` 写入或读取图片。图片当前限制 20 MiB、条目请求 4 MiB；并非通用附件服务。所有数据接口均需认证。
