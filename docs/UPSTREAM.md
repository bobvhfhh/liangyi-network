# 复刻来源与维护说明

本项目名为**两仪**（`liangyi-network`），由 [bobvhfhh](https://github.com/bobvhfhh) 维护，复刻自 [baize-projects/network](https://github.com/baize-projects/network)，原项目名称为 **Cloudflare Preferred Panel**。

| 项目 | 来源 |
| --- | --- |
| 上游仓库 | <https://github.com/baize-projects/network> |
| 复刻基线分支 | `main` |
| 复刻基线提交 | [`9ec46c492c9a6053019ad5529fa63b96d628b97d`](https://github.com/baize-projects/network/commit/9ec46c492c9a6053019ad5529fa63b96d628b97d) |
| 本仓库 | <https://github.com/bobvhfhh/liangyi-network> |
| 当前版本 | 1.2（发布元数据为 `1.2.0`，兼容旧版更新检查） |
| 许可证 | [MIT](../LICENSE)，保留 `Copyright (c) 2026 heichi233` |

仓库保留上述基线及其之前的 Git 提交历史。基线提交中的面板功能、前端资源与原始设计来自上游。当前界面使用“两仪”品牌和本地太极图标，README 截图由本仓库的界面与模拟数据重新生成，图标授权见[图片说明](./ASSETS.md)。

本复刻版在此基础上增加以下改动：

- 品牌改为“两仪”，仓库名为 `liangyi-network`；同步侧栏、登录、初始化、favicon、新绑定 2FA 显示名、反馈链接与安装文档。
- SVG 图标明确列入提交归档与 Docker 构建白名单，旧安装的目录归属、数据卷、密钥和会话标识保持兼容。

- DNS 编辑器保留非预设的有效 TTL，支持 Enterprise 的 30 秒起始值；无效已加载值要求重新选择，单独修改其他字段不再静默改成自动。
- 普通页面规则切换只修改状态，编辑按实际字段变更保留高级动作与目标约束。
- 安装及启动入口要求 Docker Engine 28.0.0+，旧引擎保留查看与停止等管理操作。

- Tunnel 和 Worker Cron 读取失败时停止全量替换；本地管理的 Tunnel 配置只读，完整保留已读取配置字段。
- Cron 按官方数组正文提交，严格检查读取与更新确认，缺少配置不再推断为清空。
- Worker 脚本格式检测只编译、不执行，区分注释或字符串中的导出文本，并使用正确的 module MIME。
- 多行 Worker Secret 可通过带遮罩的 JSON 字符串模式输入，保存换行和空白。

- KV/R2/Tunnel 配置写入的错误不回显提交正文；KV/R2 消费完整 JSON 成功确认，R2 从返回元数据读取 ETag。
- Worker 创建拒绝同名覆盖；编辑不存在脚本或缺少代码时停止上传，相关检查与写入共用原资源队列。
- 本地安装和代理配置应用采用最长 30 秒的 CA 校验 HTTPS 就绪探测，短暂握手失败可恢复，证书与真实 HTTP 错误立即返回。

- 安装器按物理目录登记 Docker 所有权，复核已有资源及旧卷挂载关系，阻止跨目录接管；固定镜像丢失时从同一提交重建。
- 状态、日志和停止命令可在安装配置损坏时使用；`panel.sh apply` 重建代理并验证 HTTPS 配置。
- D1 只读 SQL 校验区分字符串、引用标识符与真实注释，拒绝隐藏写操作、堆叠语句及未闭合输入。

- 统一登录用户名与限流键的规范化，增加来源地址总预算与限流桶数上限。
- 支持 Cloudflare API Token，并兼容旧 Global API Key；补充事务迁移、互斥凭据、跨来源和重定向拦截、错误信息脱敏。
- 无效账号 ID 返回 404，避免隐式回退到其他账号。
- 优选域名改为显式填写，SaaS 回退源要求使用当前 Zone 中既有的已代理记录，并在写入前校验。
- 增加回环 HTTPS、SSH 隧道与公网 IP 白名单部署配置，数据库和加密密钥分卷保存。
- 固定基础镜像摘要与 Actions 提交，增加登录、凭据与部署相关验证。
- 登录 TOTP 按时间计数器单次消费并原子记账；兼容已有 SQLite 管理员数据。
- KV/R2 拒绝会改变 URL 路径的点段；R2 对象键保留斜杠作为路径分隔符。
- Automation 页面转义 Cloudflare Zone 名称；非回环监听强制 HTTPS `PUBLIC_ORIGIN` 与 Secure Cookie。
- 本地来源固定到配置的 loopback `HOST:PORT`，无效显式来源配置拒绝启动；Cloudflare 超时覆盖响应体读取。
- GitHub Actions 为 pull request 运行检查，只允许 `main` 和 `v*` 标签发布镜像，并关闭 checkout 凭据持久化。
- 动态端口绑定后，路由按最新的本地来源校验真实写请求；Cloudflare 原始响应流到期立即失败并取消上游读取。
- KV/R2 列表操作对资源键编码传递，KV 控制字符键通过 JSON 字符串编辑，读取和再次保存保持原始键。
- 增加逐文件 JavaScript 语法检查脚本，使语法错误能够阻止 CI 后续构建。
- 选中账号被删除时允许通过会话接口退出、重新认证或明确选择有效账号，业务请求继续拒绝失效选择。
- Worker 绑定与 Secret 名称保留大小写，文本值保留空白；代码上传显式保留既有绑定类型、兼容日期与标志。
- 启动前校验全部既有加密字段；缺失、错误或过短密钥拒绝启动，密钥文件采用排它创建。
- MX 批量简写保留优先级 `0`、`1`，整批本地校验完成后才开始新增 DNS 记录。
- 自动优化仅更新已有页面规则状态，不按相同表达式接管用户防火墙规则；加速域名查询发生非 404 错误或主机名删除失败时停止删除 DNS。
- 初始化口令写入前收紧旧文件权限，账号批次拒绝无效条目并保留空白表单草稿行为。
- KV 详情支持游标分页，空页仍可继续加载；按精确键名去重，拒绝游标循环，并丢弃关闭详情或切换资源后的旧响应。
- Worker 列表、编辑器、路由和异步写入核对会话、账号、资源及请求序号，旧响应不再污染当前页面或释放新操作的锁。
- KV、R2、D1、Pages、Tunnel 的读取和保存绑定原资源，关闭或切换时清空 KV 草稿与 Tunnel Token，切账号时先移除旧列表。
- Cloudflare JSON 错误或损坏响应返回失败；KV 写入读取 JSON 确认，异常资源分页循环及时停止，每次列表请求最多 1000 页。
- 普通 JSON 请求要求顶层对象；DNS 批量格式保持兼容，嵌套记录、字段与删除 ID 在整批写入前校验。
- DNS、自动优化、缓存、SSL、防火墙、页面规则和证书增加账号、Zone、页面及操作身份检查；加载前清旧行，写入使用提交快照并独占至确认读取结束。
- 业务请求附带页面选中账号的身份；其他标签页切换会话账号后，旧页面返回 409，避免静默使用另一账号的凭据。
- 退出与会话过期清空旧数据及请求头，迟到的会话响应不能恢复已退出页面；初始化密钥生成期间保持操作互斥。
- Tunnel 连接 Token 解析成功 JSON 的非空字符串 result；加速部署、统计范围与操作历史隔离导航、账号及请求次序变化。

- 新管理员初始化校验 TOTP 的 Base32 格式与至少 128 位密钥长度，拒绝无效输入后不产生用户或账号记录。
- Worker 设置采用官方 multipart settings 字段，读取失败时停止；继承既有 Secret 与高级绑定，代码上传保留静态资源和原有配置；单文件编辑器拒绝多文件 MIME 内容。
- Worker 绑定表单提交单项变更，基于最新配置保留其余绑定；代码、设置、Secret 增删和 Worker 删除按实际账号与 Worker 串行。
- Pages 详情保留构建配置，表单仅提交变更字段；KV 特殊文本通过可逆 JSON 字符串编辑，严格 UTF-8 解码保留 BOM，读取失败后清空保存目标。

- Cloudflare API 默认固定官方 HTTPS；明确启用自有 HTTPS 网关或回环测试地址，敏感写入错误不回显正文。
- 本地与 CI 从完整 Git 提交归档运行文件，隔离测试与构建 runner，应用文件归 root 所有。
- 新版 WAF 使用实际规则集 ID 及唯一 ref 核对结果；保留零秒缓解时长，旧防火墙 API 停用后新版仍可用；SaaS 主机名预检提前到第一次写入之前。


首批加固见[实现提交](https://github.com/bobvhfhh/liangyi-network/commit/453645921b3629e6ad020922acc9d9c482c0ee06)。后续提交继续修复问题并完善测试、部署与文档；当前完整差异可查看[基线到 main 的比较](https://github.com/bobvhfhh/liangyi-network/compare/9ec46c492c9a6053019ad5529fa63b96d628b97d...main)。

使用方法见 [README](../README.md) 和[部署文档](../DEPLOYMENT.md)。功能问题与本复刻版的改进建议在[本仓库 Issues](https://github.com/bobvhfhh/liangyi-network/issues)反馈。
