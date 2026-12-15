# Docker 部署

默认链路为 `浏览器 → 本机或 SSH 隧道 → 127.0.0.1:8443 的 HTTPS 入口 → Docker 私网中的面板`。应用不发布宿主机端口，SQLite 与加密密钥分别保存在 `panel-data`、`panel-key` 卷中。

## 安装前准备

服务器需要 Bash、Git、curl、`sha256sum`、**Docker Engine 28.0.0+ 稳定版** 和 **Docker Compose 2.24.4+**。Ubuntu / Debian 的 `sha256sum` 随 coreutils 提供。需要能访问 GitHub 和基础镜像仓库；面板运行时需要能访问 Cloudflare API。

Ubuntu / Debian 可先安装 Git 和 curl：

```bash
sudo apt update
sudo apt install -y git curl
```

Docker 按对应系统的[官方安装说明](https://docs.docker.com/engine/install/)安装，同时安装 [Compose 插件](https://docs.docker.com/compose/install/linux/)。完成后检查：

```bash
docker version --format '{{.Server.Version}}'
docker compose version
```

这两条命令应能以安装面板时的同一账号运行，服务端与 Compose 均需达到上述版本。Docker Engine 28.0.0 修复了旧版中同一二层网络主机可访问 localhost 发布端口的问题，详见[官方端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。安装向导及管理脚本的启动、重启和应用配置命令会检查服务端版本；旧版本仍可查看状态、日志、初始化口令、导出公共 CA 和停止服务。

## 安装向导

在服务器终端运行：

```bash
git clone --depth 1 --branch main https://github.com/bobvhfhh/liangyi-network.git && bash liangyi-network/scripts/install.sh
```

向导提供两种入口：

| 选择 | 准备内容 | 访问方式 |
| --- | --- | --- |
| `1`：公网域名 | DNS-only 解析到本机的管理域名、允许访问的客户端公网 IP / CIDR、可用的 80/443 端口 | 自动申请公开信任的 HTTPS 证书，只允许白名单来源访问 |
| `2`：本地 HTTPS，默认 | 远程访问时需要 SSH 账号 | 本机或 SSH 隧道访问 `https://localhost:8443`，访问电脑需信任导出的公共 CA |

安装器依次构建固定提交镜像、启动服务并检查 HTTPS，成功后显示地址和一次性初始化口令。本地 HTTPS 最长等待 30 秒，短暂握手或连接失败会重试；证书校验失败与 HTTP 错误会直接显示失败。本地模式还会导出 `artifacts/panel-local-ca.crt` 并显示 SSH 隧道命令。将这个公共证书复制到访问电脑，导入浏览器或操作系统的受信任根证书，再打开面板。

中断后，在项目目录直接运行 `bash scripts/install.sh`，会沿用原配置继续。Docker 中的安装所有权卷锁定此物理项目目录；不要从另一 checkout 启动同名项目。`.9` 旧安装只会在现存 Compose 容器明确指向当前目录时自动登记，并保留已有命名数据卷。旧资源只有卷或网络、已无容器证明来源时会停止，请先在原部署目录恢复容器。状态、日志和停止命令按固定项目标签工作，安装配置损坏时仍可使用。运行 `bash scripts/panel.sh --help` 显示全部命令。

### 无交互安装

在项目目录运行，按实际情况选择一条：

```bash
# 没有域名，指定本地 HTTPS 端口
bash scripts/install.sh --local --port 8443

# 有域名，将示例域名和 IP 换为实际值
bash scripts/install.sh --public --domain panel.example.com --allow '203.0.113.8/32 2001:db8::8/128'
```

白名单可填写 IPv4、IPv6 或 CIDR，多个条目用空格分隔；不接受 `/0`。参数仅用于首次选择配置，安装中断后用不带参数的命令继续。

### 保存配置与更换入口

向导将入口配置写入本机的 `.env.install`，镜像 ID 保存为 `.env.image`。这两个文件均不提交到 Git。管理脚本会读取并校验它们，再使用对应的 Compose 文件；换终端后仍使用原配置。

更换域名、白名单或本地端口时，先备份 `.env.install`，再编辑对应字段：

| 字段 | 值 |
| --- | --- |
| `PANEL_INSTALL_MODE` | `local` 或 `public` |
| `PANEL_HTTPS_PORT` | 本地模式端口，1024–65535，默认 `8443` |
| `PANEL_DOMAIN` | 公网模式的小写管理域名，不带协议或路径；本地模式留空 |
| `PANEL_ALLOWED_CIDRS` | 公网模式的可信 IP / CIDR，以空格分隔；本地模式留空 |
| `PANEL_INSTALL_REVISION` | 首次安装的完整提交 ID，用于核对同一次安装的中断恢复 |

保留文件中的全部字段，值直接写在 `=` 后，不添加 shell 命令或引号。修改完成后运行 `bash scripts/panel.sh start`；若改动本地或公网 Caddyfile，接着运行 `bash scripts/panel.sh apply` 强制重建代理并检查 HTTPS 入口。切换到公网模式前完成 DNS 与端口准备；切换到本地模式后，运行 `bash scripts/panel.sh ca` 导出公共 CA，并按新端口建立 SSH 隧道。

安装向导会检查已有的 `.env.image` 及同名项目资源。已有手动部署应继续使用原目录和原 Compose 参数，按后文管理、备份或迁移，避免新安装接管已有数据卷。

## 手动部署说明

以下章节供手动 Compose 部署使用；通过向导安装的日常操作使用 `scripts/panel.sh`，它会自动带上已保存的入口配置。

若 `.env.image` 指向的固定镜像已不存在，普通升级会在停服前停止。先从最近备份恢复 `.env.image`，并确认该镜像仍可用；若旧镜像确实无法恢复，确认当前 checkout 是要部署的版本且数据库与密钥已有备份后，才运行 `sh scripts/build-hardened.sh --allow-missing-previous-image`。该命令从当前 `HEAD` 构建并更新 `.env.image`，不会保留已经丢失的镜像，也不会启动服务；构建后按原项目名、环境文件和 Compose 文件启动。安装向导部署只有在当前 `HEAD` 与 `.env.install` 的 `PANEL_INSTALL_REVISION` 一致时，才能用 `bash scripts/install.sh` 重建丢失的固定镜像。

## 本地 HTTPS 与 SSH 访问

在项目根目录运行：

```bash
sh scripts/build-hardened.sh
docker compose --env-file .env.image up -d --wait
```

Node 基础镜像和 Caddy 镜像均固定 SHA256。构建需在 Git checkout 中执行；自定义的运行代码和构建脚本先提交，再运行构建。脚本从完整提交 SHA 导出允许的运行文件，不打包工作目录里的额外文件；未提交、新增或被忽略的运行代码会使构建停止。Docker 构建失败时保留原 `.env.image`，成功后将不可变镜像 ID 写入该文件。应用程序和静态文件归 root 所有，数据与密钥目录归非 root 的 `node` 用户所有。

默认入口为 `https://localhost:8443`，使用 Caddy 本地 CA。取出公共 CA 证书并导入浏览器或操作系统的受信任根证书：

```bash
mkdir -p artifacts
docker compose --env-file .env.image cp proxy:/data/caddy/pki/authorities/local/root.crt artifacts/panel-local-ca.crt
curl --cacert artifacts/panel-local-ca.crt https://localhost:8443/api/session/status
```

在远程 VPS 运行时，把公共 CA 证书复制到客户端，在客户端建立隧道：

```bash
ssh -N -L 8443:127.0.0.1:8443 用户名@服务器地址
```

浏览器仍使用 `https://localhost:8443`。改变本地 HTTPS 端口时，应同时用 `PANEL_HTTPS_PORT` 设置宿主机映射和应用 PUBLIC_ORIGIN，例如：

```bash
export PANEL_HTTPS_PORT=9443
docker compose --env-file .env.image up -d --wait
```

此时 SSH 隧道两端也使用 9443，浏览器打开 `https://localhost:9443`，使端口与 PUBLIC_ORIGIN 一致。后续启动、升级和管理命令需保留同一个 `PANEL_HTTPS_PORT` 值；换终端后先重新执行上述 `export`。

## 初始化与账号权限

向导部署使用 `bash scripts/panel.sh token` 读取一次性口令。手动部署运行：

```bash
docker compose --env-file .env.image exec panel cat /data/setup-token.txt
```

在初始化页面创建管理员，保存 TOTP 密钥并输入当前验证码确认绑定。下一页默认选择 API Token，填写账号名称与 Token，邮箱仅用于 Global API Key 模式。账号列表不返回 Token 或 Key。

DNS Token 可按以下方式创建：

- Zone / Zone / Read。
- Zone / DNS / Edit；只查看记录时使用 Read。
- Zone Resources 选择 Include / Specific zone，限定实际管理的域名。

其他功能按实际需求增加对应权限。API 请求不会自动扩大 Token 权限。客户端按 Token 或 Global Key 选择单一认证方式，并拒绝 API 重定向。

## Cloudflare API 地址

默认 `CLOUDFLARE_API_ENDPOINT_MODE=official`，凭据只发送到 `https://api.cloudflare.com/client/v4`。启动时拒绝其他接收地址、用户信息、查询参数、片段和歧义路径，请求不能跳出配置的路径前缀。

需要自有 HTTPS API 网关时，明确设置 `CLOUDFLARE_API_ENDPOINT_MODE=custom-https` 及 `CLOUDFLARE_API_BASE_URL`。该网关会收到 Cloudflare 凭据，应由你控制。离线测试可显式使用 `loopback-http`，仅接受字面地址 `127.0.0.1` 或 `[::1]` 的本机 HTTP 服务。Compose 需在 `services.panel.environment` 中声明这两个变量；仅在宿主机 export 不会传入容器。

## 公网域名 HTTPS 与 IP 白名单

有真实域名和固定管理出口 IP 时，可使用 `compose.https.yaml`。先把域名解析到目标服务器，填写实际面板域名与可信 IP/CIDR；多个地址使用空格分隔：

```bash
export PANEL_DOMAIN=panel.example.com
export PANEL_ALLOWED_CIDRS='203.0.113.8/32 2001:db8::8/128'
docker compose --env-file .env.image -f compose.yaml -f compose.https.yaml config -q
docker compose --env-file .env.image -f compose.yaml -f compose.https.yaml up -d --wait
```

示例中的域名与文档地址需要替换。入口使用宿主机 443，80 用于 ACME 验证。Caddy 为该域名自动申请证书；未命中白名单的请求返回 403。应用 PUBLIC_ORIGIN 与该 HTTPS 域名一致，Cookie 带 Secure。

白名单检查与 Caddy 建立 TCP 连接的来源地址，不信任客户端提交的转发头。该部署模式下，管理域名应使用 DNS-only 解析；启用 Cloudflare 代理或额外 CDN 后，看到的会是代理出口地址，需要重新设计可信代理链。

运行后可从可信与非可信网络分别请求 `/api/session/status`，核对成功与 403。停止服务时使用相同的 `--env-file` 和两个 `-f` 参数。

## 加速配置

一键加速表单需要显式输入 `optimizedDomain` 与 `fallbackOrigin`：

- 优选域名是访问域名 CNAME 的目标，应由你控制或明确决定信任。
- 回退源必须属于当前 Zone，且已有代理开启的 A、AAAA 或 CNAME 记录，不能与访问域名相同。
- 服务端先查询权威 Zone、DNS 记录和当前自定义主机名，校验通过后才进行 Cloudflare 写入。自定义主机名查询被拒绝、超时或结果损坏时，DNS、SSL 与 Zone 回退源保持原样。
- 面板不再自动创建 `saas.<zone> → 6.6.6.6`，也不预填第三方优选域名。

现存加速记录仍可查看和删除。变更 SaaS fallback origin 会影响该 Zone 中使用默认回退源的 custom hostname，填写前应确认这些站点使用的回源配置。

## 限流与监听

| 参数 | 默认值 | 行为 |
| --- | --- | --- |
| RATE_LIMIT_ATTEMPTS | 8 | 账号与来源地址组合在窗口内的登录次数 |
| RATE_LIMIT_ADDRESS_ATTEMPTS | 30 | 同一来源地址在窗口内的登录总次数，成功也计数 |
| RATE_LIMIT_WINDOW_MS | 900000 | 15 分钟窗口 |
| RATE_LIMIT_MAX_BUCKETS | 10000 | 每个限流器的最大桶数；满额时拒绝新桶 |
| HOST | 原生 Node 与镜像默认 127.0.0.1；Compose 在容器私网中设为 0.0.0.0 | 应用监听地址 |
| PUBLIC_ORIGIN | Compose 自动设置；原生 loopback 启动留空时默认取配置的 HOST 与 PORT | 浏览器访问面板的固定来源；无效显式值会拒绝启动；非回环监听必须设置 HTTPS 来源 |
| SECURE_COOKIES | Compose 为 true | 会话 Cookie 仅经 HTTPS 发送 |
| TRUST_PROXY_HEADERS | false | 默认不从转发头推断来源 |

Compose 中 panel 监听 0.0.0.0 以接收同网络 Caddy 反向代理的请求，panel 端口不映射到宿主机；Caddy 是唯一 TLS 入口。直接运行镜像时默认只监听容器回环地址。若主动改为非回环监听，需配置 HTTPS `PUBLIC_ORIGIN`、启用 Secure Cookie，并将应用 HTTP 端口放在 TLS 反向代理后。地址限流按 socket 来源计数，因此经同一个反向代理访问的用户共享代理地址的登录预算。

## 数据迁移与密钥

旧数据库会自动迁移新增的认证类型和 Token 字段，原有 Global API Key 账号及密文保持可读。数据库迁移前先备份。

管理员表会新增 TOTP 已用计数器。为避免升级前仍有效的验证码被再次使用，迁移时将旧管理员的计数器推进到当前窗口之后；升级后的首次登录请等待新的 TOTP 验证码生效，等待时间少于约 60 秒。

已有部署的加密密钥必须与原数据库一起保留。原默认密钥为 `/data/secret.key`，新 Compose 使用独立卷中的 `/run/panel-key/secret.key`。迁移时，在启动新容器前把原密钥复制到这个位置，文件所有者设置为 UID/GID 1000、权限 0600。不能为已有数据库生成新密钥。

启动时会在数据库迁移前校验已有管理员 TOTP、API Token 和 Global API Key 的密文。密钥缺失、长度不足或与数据不匹配时，面板拒绝启动，并提示恢复原密钥。恢复对应密钥后，重新执行 `docker compose --env-file .env.image up -d --wait`。

也可使用原密钥的只读挂载：创建服务器本地、不提交的 `compose.override.yaml` 或 `compose.override.yml`，在其中为 `services.panel.volumes` 增加密钥文件挂载，并在同一服务的 `environment` 中显式添加 `PANEL_SECRET_KEY_FILE`，值为容器内挂载路径。当前版本会在 `.gitignore` 中忽略这两个 override 文件。文件需可由 UID/GID 1000 读取。Compose 只向容器传入配置中声明的变量，因此在宿主机单独 `export PANEL_SECRET_KEY_FILE` 不会改变容器配置。修改后运行 `docker compose --env-file .env.image -f compose.yaml -f compose.override.yaml config -q`（若使用 `.yml` 文件，将参数替换为 `compose.override.yml`）和 `up -d --wait` 使配置生效。使用该 override 时按下方手动 Compose 升级步骤操作；关于页命令会在停服前拒绝自定义 override。

备份时先停止 panel，让 SQLite 完成关闭，再复制数据目录和密钥。密钥备份应单独存放并限制访问；恢复必须使用对应密钥。默认卷名以 Compose 项目名为前缀，可通过 `docker volume ls` 核对。容器重建保留命名卷；`docker compose down -v` 会删除它们。

## 仓库改名后的已有安装

仓库已从 `bobvhfhh/baize-network-hardened` 改名为 `bobvhfhh/liangyi-network`。已有安装继续使用原目录（例如 `baize-network-hardened`），不要移动目录或重新 clone 安装。安装所有权绑定目录的物理路径，Docker 项目名、数据卷、数据库、密钥与 Cookie 名保持原值。

在原目录运行 `git remote -v`，找到指向自己复刻仓库的远端名，再更新它的地址。普通 clone 的远端名为 `origin`：

```bash
git remote set-url origin https://github.com/bobvhfhh/liangyi-network.git
```

如果远端名为 `publication`，只需更新该远端地址。关于页的安装向导升级命令会按仓库地址自动选择 `origin` 或 `publication`；指向上游 `baize-projects/network` 的远端继续保留。手动 Compose 更新时，在命令中将 `remote_name` 设置为复刻仓库使用的远端。

已有 2FA 绑定继续有效；身份验证器中的旧显示名可以保留，新绑定显示“两仪”。

GitHub Actions 配置了 Docker Hub 凭据时，默认镜像仓库名跟随新的 GitHub 仓库名。已经使用固定镜像仓库的维护者，可将 `DOCKERHUB_REPOSITORY` Secret 显式设为原镜像仓库，继续向同一地址发布。

## 升级与回退

先在原项目目录更新，保留原 Compose 项目名、配置文件和环境参数。数据库与实际使用的密钥必须一起备份；若二者不匹配，面板会拒绝启动。

### 安装向导部署

#### 网页更新

登录后打开“关于与更新”，点击“检查更新”，发现更新后点击“立即更新”并确认。页面显示检查、备份、构建、重启进度，重启时自动重新连接。更新失败时，后台进程会尝试恢复原提交、固定镜像，以及同一份备份中的数据库、WAL/SHM 和密钥；结果显示“已恢复原版本”或需要人工处理。备份保存在 `backups/web-<任务ID>/`，服务器日志保存在 `.web-update/<任务ID>.log`。

此功能需要 Linux systemd、`flock`，以及默认安装向导的命名数据卷。安装和 `panel.sh start` 会在有权限时创建安装目录专属的 `liangyi-updater-<目录标识>.service`，使用实际安装用户运行；以 sudo 安装时使用 root，以普通 Docker 用户安装时使用该用户。它只处理固定升级操作，面板容器不挂载 Docker socket。自动启用失败不会影响面板启动。没有自动启用时，在原安装目录执行一次：

```bash
sudo bash scripts/enable-web-updates.sh
```

启用命令会等待后台心跳后才报告“已就绪”；若只注册了 systemd 服务而进程没有工作，命令返回失败并显示服务状态。已有服务运行但没有心跳时，命令给出对应服务的 `sudo systemctl restart` 和日志命令，确认没有更新任务后执行；不会在更新中自动重启后台进程。普通用户没有免密 sudo 时，自动启用会明确提示上面的手动命令。

部署目录须保持 `main`、无未提交文件，且没有 Compose override。自定义部署沿用下方手动步骤。后台进程离线时按钮显示“需要启用更新服务”，页面给出启用命令并每 10 秒刷新状态；检查更新也会重新读取后台状态。没有新版本时按钮显示“已是最新版本”，无需启动更新。要关闭网页更新，使用 `systemctl disable --now` 停止上述安装目录对应的 service。

旧版更新检查需要三段式版本号；本次发布为 **1.2**，发布元数据使用 `1.2.0`，旧网页可以正常检测到。后续页面显示 1.3、1.4，发布元数据对应 `1.3.0`、`1.4.0`。旧容器不会自行获得更新按钮，须先在原安装目录运行已有的 `bash scripts/upgrade.sh` 升级一次；新版镜像同时比较构建提交，后续相同版本号的源码更新也能识别。检查失败会显示错误，不会当作“已是最新”。

#### 服务器命令与故障恢复

在服务器原安装目录执行 `bash scripts/upgrade.sh` 可以完成首次升级或手动触发更新。命令只适用于默认安装向导配置，运行前会确认当前分支为 `main`、代码改动已提交、Git 远端指向 `bobvhfhh/liangyi-network`，并且远端 `main` 可快进。它会先确认 `.env.image` 是普通文件且指向的固定镜像存在，再通过当前 Compose 配置启动一次性 shell，检查服务有效环境中没有内联密钥；随后在停服前创建权限为 `0700` 的时间戳备份目录并保存安装配置。停服后通过当前 Compose 服务备份数据库和密钥卷，在容器内校验两者非空并将备份归还给执行用户，再合并、构建和启动。构建前会用该安装目录专属标签保留当前固定镜像，供 `.env.image.previous` 回退使用。该标签只保留最近一次构建前的镜像；普通 `docker image prune` 会保留带标签镜像，`docker image prune -a` 可能删除未被容器使用的回退镜像。若固定镜像缺失，升级会在停服前停止。安装向导中断恢复仅适用于当前 `HEAD` 与 `.env.install` 中的 `PANEL_INSTALL_REVISION` 相同；若版本已更新，请按对应 Compose 参数使用手动升级与回退步骤。公网安装会自动带上 `compose.https.yaml`。自定义 Compose、手动部署或主机密钥挂载请使用下方对应的 Compose 步骤。

备份校验或合并前置检查失败时，不会继续构建；数据库或密钥备份缺失时，命令在合并代码前停止。手动执行命令时面板会保持停止，修复配置或确认备份后再继续。旧安装尚未包含 `scripts/upgrade.sh` 时，直接使用下方与原 Compose 参数一致的手动步骤完成首次升级。

升级过程分阶段失败时按下面顺序恢复：

1. 停服前的 Git、配置或远端检查失败：面板仍在运行，修复检查项后重新执行。
2. 停服后的备份、合并或构建失败：不要删除 `backups/<时间戳>/`；确认数据库和密钥备份存在后，用 `.env.image.previous` 启动旧镜像：`cp .env.image.previous .env.image && bash scripts/panel.sh start`。
3. 新镜像启动失败：先恢复 `.env.image.previous` 并启动旧镜像；若日志提示数据库迁移不兼容，再从同一时间戳备份恢复 `data/panel.sqlite` 与 `key/secret.key`，两者必须成对恢复。覆盖数据库前删除数据卷中残留的 `panel.sqlite-wal`、`panel.sqlite-shm`；若备份目录包含这两个文件，也与主库一起恢复。
4. `apply` 失败：面板容器已启动，先运行 `bash scripts/panel.sh logs` 修复代理配置，再重新运行 `bash scripts/panel.sh apply`；公网部署继续使用原域名和白名单配置。

回退镜像时：

```bash
cp .env.image .env.image.before-rollback
cp .env.image.previous .env.image
bash scripts/panel.sh start
```

### 手动 Compose 部署

手动部署请分别使用本地或公网对应的 Compose 文件，并将下面变量中的项目名、远端和环境文件改成该安装原有配置。公网模式的 Compose 文件必须包含 `compose.https.yaml`。

若安装向导旧版尚无 `scripts/upgrade.sh`，可用这里的手动命令完成首次升级；命令按当前目录保留向导安装的所有权标签。纯手动 Compose 部署继续使用 Compose 管理；其既有 `manual` 卷/网络标签不会转换成向导安装所有权，不能直接切换到 `scripts/panel.sh` 管理。

手动升级会检查工作树改动；本地 `backups/` 目录和 `compose.override.yaml`/`compose.override.yml` 必须未被 Git 跟踪，以支持从旧版首次升级和之后重复升级。Override 只允许存在一种；其他 tracked 或 untracked 改动会阻止升级。升级前会通过当前 Compose 配置启动一次性 shell，检查服务有效环境中没有内联 `PANEL_SECRET_KEY`，包括 `env_file` 注入的变量；如有，请改用 `PANEL_SECRET_KEY_FILE` 指向的密钥文件。

#### 本地 HTTPS

```bash
set -eu
umask 077
cd "$(git rev-parse --show-toplevel)"
compose_project="${COMPOSE_PROJECT_NAME:-cloudflare-panel-hardened}"
project_dir=$(pwd -P)
digest=$(printf '%s' "$project_dir" | sha256sum)
PANEL_INSTALL_OWNER=${digest%% *}
[[ $PANEL_INSTALL_OWNER =~ ^[0-9a-f]{64}$ ]] || { printf '%s\n' 'cannot compute install owner.' >&2; exit 1; }
export PANEL_INSTALL_OWNER
remote_name=origin
override_file=''
if [ -f compose.override.yaml ] && [ -f compose.override.yml ]; then printf '%s\n' '请只保留一种 compose.override.yaml 或 compose.override.yml。' >&2; exit 1; fi
if [ -f compose.override.yaml ]; then override_file=compose.override.yaml; elif [ -f compose.override.yml ]; then override_file=compose.override.yml; fi
compose_args=(--project-directory "$PWD" -p "$compose_project" --env-file "$PWD/.env.image" -f "$PWD/compose.yaml")
if [ -f .env.install ]; then compose_args+=(--env-file "$PWD/.env.install"); fi
if [ -n "$override_file" ]; then compose_args+=( -f "$PWD/$override_file" ); fi
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
test "$(git branch --show-current)" = main
test -z "$(git ls-files -- compose.override.yaml compose.override.yml backups)"
worktree_state=$(git status --porcelain=v1 --untracked-files=all -- . ':(exclude)backups/**' ':(exclude)compose.override.yaml' ':(exclude)compose.override.yml')
test -z "$worktree_state"
[ -z "${PANEL_SECRET_KEY:-}" ] || { printf '%s\n' '检测到宿主环境内联 PANEL_SECRET_KEY，请使用密钥文件配置。' >&2; exit 1; }
remote_url=$(git remote get-url "$remote_name")
normalized_url=${remote_url%/}; normalized_url=${normalized_url%.git}
case "$normalized_url" in
  https://github.com/bobvhfhh/liangyi-network|git@github.com:bobvhfhh/liangyi-network|ssh://git@github.com/bobvhfhh/liangyi-network) ;;
  *) printf '%s\n' 'remote_name 必须指向 bobvhfhh/liangyi-network。' >&2; exit 1 ;;
esac
[ -f .env.image ] && [ ! -L .env.image ] || { printf '%s\n' '镜像配置必须是普通文件。' >&2; exit 1; }
pin=$(cat .env.image)
[[ $pin =~ ^PANEL_IMAGE=(sha256:[0-9a-f]{64})$ ]] || { printf '%s\n' '镜像配置须包含一个完整的 SHA-256 镜像 ID。' >&2; exit 1; }
PANEL_IMAGE=${BASH_REMATCH[1]}
export PANEL_IMAGE
docker image inspect "$PANEL_IMAGE" >/dev/null 2>&1 || { printf '%s\n' '本地固定镜像不可用，升级已停止。' >&2; exit 1; }
git fetch "$remote_name" main
target_revision=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
git merge-base --is-ancestor HEAD "$target_revision"
docker compose "${compose_args[@]}" run --rm --no-deps --entrypoint /bin/sh panel -c 'test -z "${PANEL_SECRET_KEY:-}"' || { printf '%s\n' '检测到内联 PANEL_SECRET_KEY 或无法检查 Compose 环境，升级已停止。' >&2; exit 1; }
backup_dir="backups/$(date -u +%Y%m%d-%H%M%SZ)"
test ! -L backups
test ! -e "$backup_dir"
(umask 077 && mkdir -p -m 700 "$backup_dir")
cp .env.image .env.image.previous
cp .env.image "$backup_dir/.env.image"
if [ -f .env.install ]; then cp .env.install "$backup_dir/.env.install"; fi
chmod 600 .env.image.previous "$backup_dir"/.env.*
docker compose "${compose_args[@]}" stop panel proxy
backup_uid=$(id -u)
backup_gid=$(id -g)
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER --entrypoint /bin/sh -e BACKUP_UID="$backup_uid" -e BACKUP_GID="$backup_gid" -v "$PWD/$backup_dir:/backup" panel \
  -c 'set -eu; data_dir=${DATA_DIR:-/data}; db_path=${SQLITE_PATH:-$data_dir/panel.sqlite}; key_path=${PANEL_SECRET_KEY_FILE:-${SECRET_KEY_PATH:-$data_dir/secret.key}}; test -s "$db_path"; test -s "$key_path"; mkdir -p /backup/data /backup/key; if [ -d "$data_dir" ]; then cp -a "$data_dir"/. /backup/data/; fi; cp -L "$db_path" /backup/data/panel.sqlite; for suffix in -wal -shm; do if [ -e "$db_path$suffix" ]; then cp -L "$db_path$suffix" "/backup/data/panel.sqlite$suffix"; fi; done; cp -L "$key_path" /backup/key/secret.key; test -s /backup/data/panel.sqlite; test -s /backup/key/secret.key; chown -R "$BACKUP_UID:$BACKUP_GID" /backup/data /backup/key; chmod -R go-rwx /backup/data /backup/key'
git merge --ff-only "$target_revision"
sh scripts/build-hardened.sh
unset PANEL_IMAGE
docker compose "${compose_args[@]}" up -d --wait
docker compose "${compose_args[@]}" up -d --force-recreate --wait proxy
```

#### 公网 HTTPS

公网升级和回退都要保留原域名和白名单。向导安装会自动读取 `.env.install`。手动部署若没有该文件，请先在当前终端按原配置导出 `PANEL_DOMAIN` 和 `PANEL_ALLOWED_CIDRS`。下面的命令同时加载 `compose.yaml` 和 `compose.https.yaml`。

```bash
set -eu
umask 077
cd "$(git rev-parse --show-toplevel)"
compose_project="${COMPOSE_PROJECT_NAME:-cloudflare-panel-hardened}"
project_dir=$(pwd -P)
digest=$(printf '%s' "$project_dir" | sha256sum)
PANEL_INSTALL_OWNER=${digest%% *}
[[ $PANEL_INSTALL_OWNER =~ ^[0-9a-f]{64}$ ]] || { printf '%s\n' 'cannot compute install owner.' >&2; exit 1; }
export PANEL_INSTALL_OWNER
remote_name=origin
override_file=''
if [ -f compose.override.yaml ] && [ -f compose.override.yml ]; then printf '%s\n' '请只保留一种 compose.override.yaml 或 compose.override.yml。' >&2; exit 1; fi
if [ -f compose.override.yaml ]; then override_file=compose.override.yaml; elif [ -f compose.override.yml ]; then override_file=compose.override.yml; fi
compose_args=(--project-directory "$PWD" -p "$compose_project" --env-file "$PWD/.env.image" -f "$PWD/compose.yaml" -f "$PWD/compose.https.yaml")
if [ -f .env.install ]; then compose_args+=(--env-file "$PWD/.env.install"); fi
if [ -n "$override_file" ]; then compose_args+=( -f "$PWD/$override_file" ); fi
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
test "$(git branch --show-current)" = main
test -z "$(git ls-files -- compose.override.yaml compose.override.yml backups)"
worktree_state=$(git status --porcelain=v1 --untracked-files=all -- . ':(exclude)backups/**' ':(exclude)compose.override.yaml' ':(exclude)compose.override.yml')
test -z "$worktree_state"
[ -z "${PANEL_SECRET_KEY:-}" ] || { printf '%s\n' '检测到宿主环境内联 PANEL_SECRET_KEY，请使用密钥文件配置。' >&2; exit 1; }
remote_url=$(git remote get-url "$remote_name")
normalized_url=${remote_url%/}; normalized_url=${normalized_url%.git}
case "$normalized_url" in
  https://github.com/bobvhfhh/liangyi-network|git@github.com:bobvhfhh/liangyi-network|ssh://git@github.com/bobvhfhh/liangyi-network) ;;
  *) printf '%s\n' 'remote_name 必须指向 bobvhfhh/liangyi-network。' >&2; exit 1 ;;
esac
[ -f .env.image ] && [ ! -L .env.image ] || { printf '%s\n' '镜像配置必须是普通文件。' >&2; exit 1; }
pin=$(cat .env.image)
[[ $pin =~ ^PANEL_IMAGE=(sha256:[0-9a-f]{64})$ ]] || { printf '%s\n' '镜像配置须包含一个完整的 SHA-256 镜像 ID。' >&2; exit 1; }
PANEL_IMAGE=${BASH_REMATCH[1]}
export PANEL_IMAGE
docker image inspect "$PANEL_IMAGE" >/dev/null 2>&1 || { printf '%s\n' '本地固定镜像不可用，升级已停止。' >&2; exit 1; }
git fetch "$remote_name" main
target_revision=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
git merge-base --is-ancestor HEAD "$target_revision"
docker compose "${compose_args[@]}" run --rm --no-deps --entrypoint /bin/sh panel -c 'test -z "${PANEL_SECRET_KEY:-}"' || { printf '%s\n' '检测到内联 PANEL_SECRET_KEY 或无法检查 Compose 环境，升级已停止。' >&2; exit 1; }
backup_dir="backups/$(date -u +%Y%m%d-%H%M%SZ)"
test ! -L backups
test ! -e "$backup_dir"
(umask 077 && mkdir -p -m 700 "$backup_dir")
cp .env.image .env.image.previous
cp .env.image "$backup_dir/.env.image"
if [ -f .env.install ]; then cp .env.install "$backup_dir/.env.install"; fi
if [ ! -f .env.install ]; then
  printf 'PANEL_INSTALL_MODE=public\nPANEL_DOMAIN=%s\nPANEL_ALLOWED_CIDRS=%s\n' \
    "$PANEL_DOMAIN" "$PANEL_ALLOWED_CIDRS" > "$backup_dir/manual.env"
  chmod 600 "$backup_dir/manual.env"
fi
chmod 600 .env.image.previous "$backup_dir"/.env.*
docker compose "${compose_args[@]}" stop panel proxy
backup_uid=$(id -u)
backup_gid=$(id -g)
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER --entrypoint /bin/sh -e BACKUP_UID="$backup_uid" -e BACKUP_GID="$backup_gid" -v "$PWD/$backup_dir:/backup" panel \
  -c 'set -eu; data_dir=${DATA_DIR:-/data}; db_path=${SQLITE_PATH:-$data_dir/panel.sqlite}; key_path=${PANEL_SECRET_KEY_FILE:-${SECRET_KEY_PATH:-$data_dir/secret.key}}; test -s "$db_path"; test -s "$key_path"; mkdir -p /backup/data /backup/key; if [ -d "$data_dir" ]; then cp -a "$data_dir"/. /backup/data/; fi; cp -L "$db_path" /backup/data/panel.sqlite; for suffix in -wal -shm; do if [ -e "$db_path$suffix" ]; then cp -L "$db_path$suffix" "/backup/data/panel.sqlite$suffix"; fi; done; cp -L "$key_path" /backup/key/secret.key; test -s /backup/data/panel.sqlite; test -s /backup/key/secret.key; chown -R "$BACKUP_UID:$BACKUP_GID" /backup/data /backup/key; chmod -R go-rwx /backup/data /backup/key'
git merge --ff-only "$target_revision"
sh scripts/build-hardened.sh
unset PANEL_IMAGE
docker compose "${compose_args[@]}" up -d --wait
docker compose "${compose_args[@]}" up -d --force-recreate --wait proxy
```

备份失败时不要继续合并或构建；面板会保持停止。恢复 `data/panel.sqlite` 和对应的 `key/secret.key` 时，先恢复 `.env.image`、数据库和密钥，再按同一组 Compose 参数启动。覆盖数据库前删除数据卷中残留的 `panel.sqlite-wal`、`panel.sqlite-shm`；若备份目录包含这两个文件，也与主库一起恢复。需要回退数据库格式时，同时恢复升级前的数据库与密钥。

回退时请按部署方式选择一段命令。两段命令都会恢复旧镜像配置，保留原项目名并加载已有的 `.env.install` 和 Compose override 文件。公网部署还会加载 `compose.https.yaml`；没有 `.env.install` 时，公网回退命令会读取最近一次升级备份中的 `manual.env`。

本地回退命令：

```bash
set -eu
cd "$(git rev-parse --show-toplevel)"
compose_project="${COMPOSE_PROJECT_NAME:-cloudflare-panel-hardened}"
project_dir=$(pwd -P)
digest=$(printf '%s' "$project_dir" | sha256sum)
PANEL_INSTALL_OWNER=${digest%% *}
[[ $PANEL_INSTALL_OWNER =~ ^[0-9a-f]{64}$ ]] || { printf '%s\n' 'cannot compute install owner.' >&2; exit 1; }
export PANEL_INSTALL_OWNER
unset PANEL_IMAGE COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
cp .env.image .env.image.before-rollback
cp .env.image.previous .env.image
compose_args=(--project-directory "$PWD" -p "$compose_project" --env-file "$PWD/.env.image" -f "$PWD/compose.yaml")
if [ -f .env.install ]; then compose_args+=(--env-file "$PWD/.env.install"); fi
if [ -f compose.override.yaml ] && [ -f compose.override.yml ]; then printf '%s\n' '请只保留一种 compose.override.yaml 或 compose.override.yml。' >&2; exit 1; fi
if [ -f compose.override.yaml ]; then compose_args+=( -f "$PWD/compose.override.yaml" ); elif [ -f compose.override.yml ]; then compose_args+=( -f "$PWD/compose.override.yml" ); fi
docker compose "${compose_args[@]}" up -d --wait
```

公网回退命令：

```bash
set -eu
cd "$(git rev-parse --show-toplevel)"
compose_project="${COMPOSE_PROJECT_NAME:-cloudflare-panel-hardened}"
project_dir=$(pwd -P)
digest=$(printf '%s' "$project_dir" | sha256sum)
PANEL_INSTALL_OWNER=${digest%% *}
[[ $PANEL_INSTALL_OWNER =~ ^[0-9a-f]{64}$ ]] || { printf '%s\n' 'cannot compute install owner.' >&2; exit 1; }
export PANEL_INSTALL_OWNER
unset PANEL_IMAGE COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
cp .env.image .env.image.before-rollback
cp .env.image.previous .env.image
compose_args=(--project-directory "$PWD" -p "$compose_project" --env-file "$PWD/.env.image" -f "$PWD/compose.yaml" -f "$PWD/compose.https.yaml")
if [ -f .env.install ]; then
  compose_args+=(--env-file "$PWD/.env.install")
else
  manual_env_file=$(find backups -mindepth 2 -maxdepth 2 -type f -name manual.env | sort | tail -n 1)
  [ -n "$manual_env_file" ] || { printf '%s\n' '找不到公网手动部署的备份配置 manual.env。' >&2; exit 1; }
  compose_args+=(--env-file "$PWD/$manual_env_file")
fi
if [ -f compose.override.yaml ] && [ -f compose.override.yml ]; then printf '%s\n' '请只保留一种 compose.override.yaml 或 compose.override.yml。' >&2; exit 1; fi
if [ -f compose.override.yaml ]; then compose_args+=( -f "$PWD/compose.override.yaml" ); elif [ -f compose.override.yml ]; then compose_args+=( -f "$PWD/compose.override.yml" ); fi
docker compose "${compose_args[@]}" up -d --wait
```

若需回退数据库格式，先恢复备份中的数据库与密钥；使用主机密钥挂载或其他 override 时，把升级时的相同 `-f` 参数追加到回退命令。

## 手写 D1 SQL

`ENABLE_D1_SQL_CONSOLE=false` 默认禁止手写 SQL。使用本文 Compose 时，在 `services.panel.environment` 中将该字段改为 `"true"`，再运行 `docker compose --env-file .env.image up -d --wait`。开启后默认只允许单条 SELECT/WITH，按 SQL 引号与注释语法校验；字符串中的注释符号不能隐藏写操作。同处的 `ENABLE_D1_SQL_MUTATIONS` 也改为 `"true"` 才允许写入和 DDL。维护结束后将相应字段恢复为 `"false"` 并重新启动。
