# 免费域名与升级入口改进

目标：删除 Gname、接入 DigitalPlat API，优化界面，将升级流程收进脚本。

- [x] DigitalPlat Token、域名字段、分页、失败、旧清单兼容与 Gname 拒绝测试。
- [x] 固定官方地址的只读适配器，凭据加密保存。
- [x] 删除 Gname 接入，优化连接区、域名卡片和移动布局。
- [x] 删除需求开发菜单，关于与更新放到最后。
- [x] 提取 scripts/upgrade.sh，保留原安全检查与备份测试。
- [x] 定向及全量验证、文档更新与桌面/手机界面检查。
验收步骤：冻结代码后，使用“Claude审查”配置独立复查。

本地验证：全量 1744 项，1741 通过、3 项 Windows 符号链接用例跳过；定向 79 项，78 通过、1 项跳过；语法检查、构建上下文与 diff 检查通过。Playwright 在 1440px 和 390px 下验证表单切换、连接保存与自动同步、域名详情、导航顺序和升级命令复制，未发现控制台错误。Browser plugin not available，采用 Playwright；没有真实 DigitalPlat Token，未做账户联调。

官方接口 https://domain-api.digitalplat.org/api/v1/domains 未认证返回 JSON 401。官方 FreeDomain 教程将外部 DNS API 与域名 API 分开。本轮不提交或推送。

独立审查后已补充：旧 Gname 连接可经删除接口清理，无需解密旧凭据；DigitalPlat HTTP 401/403 提示 Token 无效或缺少读取权限。新增两项失败回归后修复，两项与现有服务商测试共 23 项通过，待只读复查。
