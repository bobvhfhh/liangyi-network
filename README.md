# 两仪 · Cloudflare 管理面板

<img src="./public/assets/liangyi-icon.svg" alt="两仪太极图标" width="64" height="64" />

一个通过 Docker 部署的 Cloudflare 第三方管理面板，支持多账号切换、DNS、域名配置、Workers、Pages、D1、R2、KV、Tunnels 和 SaaS 加速工作流。

本项目复刻自 [baize-projects/network](https://github.com/baize-projects/network) 的 `main` 分支，基于提交 [`9ec46c492c9a6053019ad5529fa63b96d628b97d`](https://github.com/baize-projects/network/commit/9ec46c492c9a6053019ad5529fa63b96d628b97d) 继续开发，保留上游源码历史与 `heichi233` 的 MIT 署名。

**两仪**使用阴阳相生的太极图作为标识。仓库名 `liangyi-network` 中，`liangyi` 是“两仪”的拼音，`network` 表示网络管理。当前版本为 **`0.1.1-hardened.16`**，源码维护于 [bobvhfhh/liangyi-network](https://github.com/bobvhfhh/liangyi-network)。图标的来源与授权见[图片说明](./docs/ASSETS.md)。
登录面板后，可在“关于与更新”检查发布版本与源码更新，点击更新并查看备份、构建和重启进度。

## 一条命令安装

在 Linux 服务器准备好 **Bash、Git、curl、sha256sum、Docker Engine 28.0.0+ 稳定版和 Docker Compose 2.24.4+**，并确认当前账号可运行 Docker；缺少工具时看[安装前准备](./DEPLOYMENT.md#安装前准备)。在准备存放项目的目录运行这一条命令：

```bash
git clone --depth 1 --branch main https://github.com/bobvhfhh/liangyi-network.git && bash liangyi-network/scripts/install.sh
```

按提示选择访问方式：

- **选 `1`：有域名。** 填写管理域名和你电脑的公网 IP，脚本自动配置 HTTPS 证书和访问白名单。域名需先用 **DNS-only** 解析到服务器，并放行服务器的 **80/443** 端口。
- **选 `2` 或回车：没有域名。** 使用本地 HTTPS；装在 VPS 上时，按脚本给出的命令建立 SSH 隧道，并把导出的公共 CA 证书复制到访问电脑、导入受信任根证书。

脚本会自动构建镜像、启动服务、检查 HTTPS，最后显示**访问地址、初始化口令和管理命令**。首次构建需要下载基础镜像，请等待完成。

打开显示的地址，输入初始化口令，创建管理员、绑定身份验证器的 **TOTP**，再填写 Cloudflare **API Token** 即可使用。[DNS 最小权限设置见下方](#cloudflare-最小权限)。

安装中断后，保留原目录，在该目录内运行 `bash scripts/install.sh` 继续；仍在 clone 时的父目录则运行 `bash liangyi-network/scripts/install.sh`。已有安装的更新与从旧名 `baize-network-hardened` 升级，按[升级说明](./DEPLOYMENT.md#升级与回退)在原安装目录操作。若当前安装版本还没有 `scripts/upgrade.sh`，首次升级请使用该文档中的手动 Compose 步骤；启用后台更新进程后即可在页面点击更新。

## 功能

- **初始化与登录**：一次性初始化口令、管理员账户、强制 TOTP 双因素认证、HttpOnly 随机会话与登录后写操作的 CSRF 校验。
- **多账号管理**：保存多个 Cloudflare 账号，登录后在顶部切换；新账号默认使用限定权限的 API Token，同时兼容 Global API Key。
- **域名与 DNS**：读取、新增 Zone；添加后弹出实际分配的全部名称服务器，支持单条、逗号分隔及逐行复制，域名列表可重新查看；DNS 创建和编辑支持 A、AAAA、CNAME、TXT、MX、NS，支持批量新增、批量删除及按类型、域名和内容/IP 搜索。
- **单域名配置**：管理 SSL/TLS、缓存、防火墙、统计分析、页面规则和证书。
- **Workers 与开发资源**：管理 Worker 脚本、路由、自定义域、绑定、Secrets、定时任务，以及 Pages、D1、R2、KV、Tunnels 和 Worker 模板。
- **SaaS 加速与 Worker 优选**：显式选择优选域名，SaaS 加速需填写经过校验的自有回退源。
- **SaaS 优选管理**：独立管理回退源、开启代理的 CNAME 入口和自定义主机名，展示域名所有权、HTTP/TXT 证书验证及实际状态。
- **服务商域名**：DNSHE 管理已有域名及 DNS；DigitalPlat 使用 API Token 同步域名、到期日与名称服务器，可关联 Cloudflare Zone。
- **数据与历史**：SQLite 持久化、scrypt 密码哈希、AES-256-GCM 敏感字段加密和管理操作结果记录。

D1 SQL 控制台默认关闭，显式设置 `ENABLE_D1_SQL_CONSOLE=true` 后默认只允许单条 SELECT/WITH 查询；写入还需 `ENABLE_D1_SQL_MUTATIONS=true`。R2 对象与 KV 值通过文本编辑器读写。

### 本版加固

| 项目 | 当前行为 |
| --- | --- |
| 新管理员 2FA | TOTP 密钥须为合法 Base32，解码后至少 128 位；密钥格式或验证码错误时不创建管理员 |
| 认证输入与重试 | 管理员、登录和 Cloudflare 凭据字段要求字符串；登录选择已删除账号时保留验证码与原会话，可用同一码纠正选择后重试 |
| 登录限流 | 统一用户名规范化；每个账号与来源地址组合默认 15 分钟 8 次，同一来源地址共 30 次，成功登录也计入地址预算 |
| 限流存储 | 过期清理，每个限流器最多 10,000 个桶；满额时拒绝新桶，保留已有计数 |
| Cloudflare 凭据 | 默认使用 API Token；单次请求只采用一种认证方式，默认只向官方 HTTPS API 发送凭据，自定义 HTTPS 地址须显式启用；拒绝 API 重定向，响应与错误信息过滤凭据；已删除的账号选择可通过退出、重新登录或明确切换恢复 |
| 加速配置 | 优选域名由用户填写；SaaS 回退源需属于当前 Zone，并已有开启代理的 A、AAAA 或 CNAME 记录；自定义主机名预检失败时停止全部写入 |
| 默认入口 | 宿主机仅开放 `127.0.0.1:8443` 的 HTTPS 入口，远程管理通过 SSH 隧道 |
| 公网入口 | 可选域名 HTTPS 配置，必须填写可信 IP/CIDR 白名单；未命中返回 403 |
| 容器与密钥 | 应用以非 root 用户运行，根文件系统只读、移除 capabilities，数据库与加密密钥分卷保存；启动前校验已有密文，密钥缺失或错误时拒绝启动 |
| 来源与 Cookie | 本地来源固定到配置的 `HOST:PORT`，动态端口在监听后同步到路由校验；无效 `PUBLIC_ORIGIN` 拒绝启动；非回环监听强制 HTTPS 来源和 Secure Cookie |
| Cloudflare 请求 | 超时覆盖完整响应体；JSON 失败或损坏响应返回错误，KV/R2 写入读取完整成功确认，敏感写入错误不回显提交正文，开发资源列表检测重复游标并限制页数 |
| KV/R2 资源键 | 读取、保存与删除保留原始键名；控制字符键以 JSON 字符串显示和编辑，避免浏览器规范化后操作其他键 |
| KV 列表 | 支持游标分页、空页后继续加载与失败重试；精确键名去重，切换资源后丢弃旧响应 |
| Worker 绑定与代码 | 名称区分大小写，变量与 Secret 值保留空白；设置按官方 multipart 契约提交，既有 Secret 与高级绑定通过继承保留；代码上传保留静态资源、绑定及兼容配置，读取失败时停止写入 |
| Worker 创建与更新 | 同名创建返回 409；编辑不存在的脚本返回 404，缺少代码返回 400；存在性检查与写入在本面板同一 Worker 队列内执行；创建、部署或表单校验失败时保留名称与代码草稿 |
| Worker 编辑格式 | 单文件 JavaScript 编辑器；按语法编译结果选择 classic 或 module，模块文件使用官方 MIME；格式检测不执行代码，多文件 MIME 响应停止编辑 |
| Worker Secret 文本 | 默认密码框遮罩；多行内容选择 JSON 字符串模式，以 `\n`、`\r` 保留原始换行 |
| Cron 与 Tunnel 配置 | 成功读取后才能保存；读取失败或本地管理的 Tunnel 配置禁止替换，成功读取的显式空数组仍可提交；Cron 按官方数组正文发送并检查确认 |
| Worker 并发写入 | 绑定表单提交单项变更，服务端基于最新配置继承其余绑定；代码、设置、Secret 增删与删除按账号和 Worker 串行，失败后释放队列 |
| Pages 构建配置 | 从成功读取的配置预填，仅提交实际变更；单独修改生产分支保留构建命令与目录，支持明确清空字段 |
| KV 文本保真 | Value 读写上限统一为 5 MiB；读取在流式阶段限制上游响应大小，写入保留 JSON 转义空间；前导换行、CRLF、CR 和 NUL 用 JSON 字符串编辑，读取保留 UTF-8 BOM，无效 UTF-8 停止文本读取，失败读取清空保存目标 |
| DNS TTL 编辑 | 保留非预设有效值和 Enterprise 30 秒起始值，异常已加载值要求重新选择 |
| 页面规则编辑 | 切换只改状态，表单只提交实际变更，基于最新规则保留高级动作与匹配条件 |
| Docker 启动检查 | 安装及 start/restart/apply 要求 Engine 28.0.0+ 稳定版；旧版仍可查看日志、停止及导出初始化口令和 CA |
| DNS 批量管理 | 写入前校验整批记录及字段类型、删除 ID；兼容数组和对象格式，MX 简写保留优先级 `0`、`1` |
| 编辑与切换 | Workers、KV、R2、D1、Pages 和 Tunnels 的请求绑定发起时账号及资源；旧响应不能覆盖新编辑器，加载新列表前移除旧行 |
| 域名操作一致性 | DNS、自动优化、缓存、SSL、防火墙、页面规则和证书核对账号、Zone 与页面代次；同组写入串行，手动刷新不能接管写锁，提交内容在重绘前读取 |
| 多标签页与会话 | 业务请求携带页面选中的账号身份；其他标签页已切账号时返回 409，刷新后再操作；退出与会话过期清空旧数据和请求头 |
| Tunnel Token 与辅助页面 | 从成功 JSON 的字符串 result 读取连接 Token；加速部署保留提交快照与同域名操作锁，统计与历史仅采用当前请求结果 |
| 统计日期范围 | 自定义范围最多 90 天，查询上限覆盖全部日期，保留逐日数据与完整汇总 |
| 缓存与 SSL 开关 | 写入前校验整批设置的布尔类型，拒绝字符串等错误类型；TLS 1.3 保留 `zrt` 选项 |
| HTTP 输入 | 普通接口要求 JSON 对象；DNS 批量接口保留数组兼容，错误结构统一返回 400 |
| 自动优化与删除 | 切换页面规则仅修改状态，防火墙仅管理面板标识规则；加速域名查询发生非 404 错误或主机名删除失败时保留 DNS |
| 敏感写入错误 | Worker Secret、含 Secret 的设置、脚本上传、Tunnel 密钥和证书私钥的上游失败使用固定文案，操作历史保留状态码 |
| 新版 WAF | 使用实际 ruleset ID 新增规则，以唯一 ref 核对结果；保留零秒缓解时长；旧版防火墙接口停用时现代 WAF 与速率限制规则仍可管理 |
| 构建来源 | 本地与 CI 从同一个完整 Git 提交生成允许列表归档；未提交运行代码拒绝正式构建，应用文件归 root 所有 |
| 构建与发布 | Node、Caddy 镜像及 Actions 固定摘要或提交；测试和镜像构建使用独立 runner，Dockerfile RUN 禁用网络；仅允许 `main` 与 `v*` 标签发布，实际 Docker Hub Token 仅在登录步骤读取 |

## 界面预览

以下图片由两仪界面使用本地模拟数据生成，展示域名、DNS 和 Worker 优选功能。

### 域名列表

![域名列表](./docs/screenshots/domain-list.jpg)

### DNS 记录

![DNS 记录](./docs/screenshots/dns-records.jpg)

### Worker 优选

![Worker 优选](./docs/screenshots/workers-preferred-route.jpg)

## Cloudflare 最小权限

在 [Cloudflare API Token 页面](https://dash.cloudflare.com/profile/api-tokens) 创建适合实际管理范围的 Token。

仅管理指定域名的 DNS 时，可使用：

| 设置 | 选择 |
| --- | --- |
| 权限 | `Zone / Zone / Read` |
| DNS 权限 | `Zone / DNS / Edit`；只查看时选择 `Read` |
| Zone Resources | `Include / Specific zone`，选择实际管理的域名 |

初始化时选 API Token 模式，无需填写 Cloudflare 邮箱。Workers、Pages、D1、R2、KV、Tunnels、证书和 SaaS 功能，按实际使用情况增加对应 Account 或 Zone 权限。部分功能还取决于 Cloudflare 套餐与功能开通状态；权限不足时，界面显示对应的 Cloudflare API 错误。

## 一键加速与 Worker 优选

优选域名需由你明确填写。访问域名会写为指向该目标的 **DNS-only CNAME**，因此应使用自己控制或明确信任的解析目标。

SaaS 一键加速还需要满足以下条件：

- 当前 Zone 已存在自己的回退源域名，并配置开启代理的 A、AAAA 或 CNAME 记录。
- 回退源属于当前 Zone，且不同于本次访问域名。
- 源站域名若属于当前 Zone，需已配置 A、AAAA 或 CNAME 记录。
- Cloudflare for SaaS 已具备所需能力，账号凭据具备相应权限。

面板读取实际 Zone 和 DNS 记录，校验通过后写入访问域名的 CNAME、将整个 Zone 的 SSL 模式设为 **严格（strict）**、设置 SaaS fallback origin，并创建或更新访问域名对应的 custom hostname。SSL 模式影响整个 Zone；fallback origin 影响使用默认回退源的其他 custom hostname，需与这些站点的回源配置保持一致。缓存时间在域名缓存设置或页面规则中配置。Worker 优选同样要求显式填写优选域名。

## 常用操作

### SaaS 优选

在侧栏打开 **SaaS优选**，选择承载 Cloudflare for SaaS 的域名：

1. 在该 Zone 的 DNS 中准备开启代理的 A、AAAA 或 CNAME 回退源，再填写完整回退源主机名并保存。
2. 创建该 Zone 下的 CNAME 入口，例如 `edge.example.com`，指向回退源。已有同名冲突记录时界面显示错误。
3. 添加客户访问主机名，选择 HTTP 或 TXT 证书验证。按页面分别列出的所有权验证与证书验证完成配置，将客户 CNAME 指向接入入口，然后刷新状态。

主机名状态与 SSL 状态均为 `active` 后完成接入。删除主机名前需要确认目标。此页面的操作独立提交，回退源变更会影响使用默认回源的自定义主机名。Cloudflare API Token 需具有所选域名的 Zone 读取、DNS 编辑和 SSL 与证书编辑权限，并已开通 Cloudflare for SaaS。

### 免费域名与服务商连接

在侧栏打开 **免费域名**，选择服务商并保存连接：

| 服务商 | 连接凭据 | 可用操作 |
| --- | --- | --- |
| DNSHE | 后台 API Management 创建的 API Key、API Secret | 同步已有域名和到期时间，管理 A、AAAA、CNAME、TXT、MX 记录 |
| DigitalPlat | 在 DigitalPlat 后台创建具备域名读取权限的 API Token | 自动同步域名、到期日、名称服务器，关联 Cloudflare Zone |

凭据加密保存于服务端 SQLite。选择连接后刷新域名，点击“管理 DNS”读取并编辑记录；失败保存保留记录草稿。DNS 写入所选服务商，若已把名称服务器委派给 Cloudflare，应通过同名域名的“Cloudflare DNS”入口管理生效记录。

DigitalPlat 使用固定官方地址 `https://domain-api.digitalplat.org/api/v1/domains`，通过 `Authorization: Bearer` 认证读取域名清单。域名解析由实际 DNS 托管商管理。旧版本的手动清单继续保留，可添加新的 API 连接同步官方数据。移除连接只清理面板中的连接和手动清单，已注册域名与远端 DNS 继续保留。

接口依据：[DNSHE API](https://github.com/dnshe/DNSHE-FreeDomains/blob/main/docs/api.md)、[DigitalPlat 官方 API 说明](https://github.com/DigitalPlatDev/FreeDomain/blob/main/documents/tutorial/platform/1.6-api-overview.md)、[Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/)。

### 现有安装更新

安装向导部署后，在“关于与更新”点击“检查更新”，发现更新后点击“立即更新”。系统先备份数据库与密钥，再构建、重启并显示结果；重启期间页面会自动重新连接。检测同时核对发布版本和镜像源码提交，版本号相同但 `main` 有新代码也会提示更新。

网页更新使用服务器上的 systemd 进程。安装向导或 `panel.sh start` 会在具备权限时自动启用；若页面提示尚未启用，在服务器原安装目录执行一次 `sudo bash scripts/enable-web-updates.sh`。旧版 `.15` 仍可用 `bash scripts/upgrade.sh` 完成首次升级，之后使用页面按钮。更早没有该脚本的安装按[首次升级步骤](./DEPLOYMENT.md#升级与回退)操作。

手动 Compose 部署请按 [DEPLOYMENT.md 的升级步骤](./DEPLOYMENT.md#升级与回退)执行，并保留原部署的 Compose 项目名、配置文件和环境参数。

### 日常管理

使用安装向导部署后，先进入项目目录：

```bash
cd liangyi-network
```

| 操作 | 命令 |
| --- | --- |
| 查看状态 | `bash scripts/panel.sh status` |
| 查看日志 | `bash scripts/panel.sh logs` |
| 重启 | `bash scripts/panel.sh restart` |
| 停止 / 启动 | `bash scripts/panel.sh stop` / `bash scripts/panel.sh start` |
| 应用 Caddyfile 配置 | `bash scripts/panel.sh apply` |
| 再次查看初始化口令 | `bash scripts/panel.sh token` |
| 导出本地 HTTPS 公共 CA 证书 | `bash scripts/panel.sh ca` |

管理脚本会记住安装时选择的域名、白名单和端口。更新、备份、回退及手动 Compose 部署见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

## 项目结构

```text
src/
  app.js                    # HTTP 应用组装
  bootstrap.js              # 服务与依赖组装
  server.js                 # 监听与启动入口
  config/                   # 运行配置
  controllers/              # HTTP 控制器
  routes/                   # API 路由、鉴权与 CSRF
  services/                 # 认证、限流、SQLite 与 Cloudflare 服务
  middleware/               # 静态文件处理
  lib/                      # HTTP、安全头与通用工具
public/                     # 浏览器静态资源
deploy/                     # 本地与公网 Caddy 配置
scripts/                    # 安装向导、日常管理、镜像构建与语法检查
test/                       # Node.js 回归测试
compose.yaml                # 回环 HTTPS + SSH 访问
compose.https.yaml          # 公网 HTTPS 与 IP 白名单覆盖配置
DEPLOYMENT.md               # 部署、迁移、备份与回退
```

## 开发与验证

### 本地开发

安装 Node.js 24 后，在项目根目录运行：

```bash
npm run dev
```

默认打开 `http://127.0.0.1:3000`，首次初始化口令保存在 `data/setup-token.txt`，数据库与加密密钥分别为 `data/panel.sqlite`、`data/secret.key`。这是原生 Node 启动配置；安装向导的 Docker 入口默认为 `https://localhost:8443`，数据库保存在 `panel-data` 卷，加密密钥通过 `panel-key` 卷挂载于 `/run/panel-key/secret.key`。

常用环境变量如下，更多配置示例见 [.env.example](./.env.example)：

| 变量 | 原生 Node 默认值与行为 |
| --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `3000` |
| `DATA_DIR` / `SQLITE_PATH` | 项目根目录下的 `data` / 该目录下的 `panel.sqlite` |
| `SECRET_KEY_PATH` / `SETUP_TOKEN_PATH` | 数据目录下的 `secret.key` / `setup-token.txt`；口令文件仅在首次初始化时生成 |
| `PUBLIC_ORIGIN` / `SECURE_COOKIES` | 默认按 `HOST:PORT` 推导 HTTP 来源 / `false`；非回环监听要求 HTTPS 来源与 Secure Cookie |
| `CLOUDFLARE_REQUEST_TIMEOUT_MS` | `15000`，Cloudflare 请求超时，单位毫秒 |
| `ENABLE_D1_SQL_CONSOLE` / `ENABLE_D1_SQL_MUTATIONS` | 均为 `false`，按需显式设置为 `true` |

应用从进程环境读取配置，`npm run dev` 不会自动加载 `.env` 文件。Docker 配置需写入 Compose 的 `services.panel.environment`；向导的域名、白名单和 HTTPS 端口由 `.env.install` 保存，设置方法见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

### 本地检查

JavaScript 语法检查和自动化回归支持 Windows 与 Linux 的 Node.js 24。POSIX 文件权限校验在 Linux 等支持该权限语义的平台执行，CI 使用 Ubuntu 与 Node.js 24.23.0。在项目根目录运行：

```bash
npm run check && npm test
```

**`npm run check`：JavaScript 语法检查。** 执行 `node scripts/check-syntax.js`，递归查找 `src`、`public`、`test` 和 `scripts` 中的 `.js` 文件，逐个调用 `node --check` 检查语法。成功时除 npm 的脚本信息外通常没有额外输出，退出码为 `0`；发现语法错误时输出错误位置，并以非零状态退出。适合修改 JavaScript 后快速检查。

PowerShell 中可分别运行 `npm.cmd run check` 和 `npm.cmd test`，避免 `npm.ps1` 被执行策略拦截。

**`npm test`：自动化回归测试。** 执行 `node --test test/*.test.js`，使用 Node.js 内置测试运行器执行 `test` 目录下的 `*.test.js` 测试。测试使用临时 SQLite 和本地模拟 Cloudflare API，覆盖登录限流、API Token 认证、旧数据库迁移、凭据过滤、来源校验、DNS、开发资源和加速配置。运行时输出用例结果，结束时汇总测试总数、通过数和失败数；全部通过时失败数为 `0`、退出码为 `0`，失败时输出用例详情并以非零状态退出。

上面的单行命令会先检查语法，通过后再运行功能回归。

部署脚本验证使用 Linux 环境，还需要 Python 3、Git 和 Bash；Windows 用户可在 WSL 发行版中运行。在项目根目录运行：

```bash
sh test/build-context.sh && bash test/installer.sh
```

### 验证记录

逐轮问题、修复与实际验证结果见[仓库查漏补缺记录](./docs/REPOSITORY-AUDIT-2026-12-07.md)。2026-12-07 的品牌、改名、旧版升级和 HTTPS 验证见[安全复核记录](./docs/SECURITY-REVIEW.md)，上一版记录见 [.13 记录](./docs/SECURITY-REVIEW-HARDENED13.md)。这些记录标注各次验证的提交、环境和结果；当前提交的检查由上述命令及 GitHub Actions 执行。

## 许可与致谢

本项目沿用 [MIT License](./LICENSE)，保留原作者 **`Copyright (c) 2026 heichi233`** 及许可正文。

感谢 [baize-projects/network](https://github.com/baize-projects/network) 提供原始面板与功能实现。本仓库在其源码历史上维护凭据、登录、加速配置和部署流程的加固变更，完整基线和差异说明见[复刻来源与维护说明](./docs/UPSTREAM.md)。
