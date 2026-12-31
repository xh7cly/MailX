<img src="branding/logo.svg" width="96" alt="MailV">

# MailV

[English](README.md) · [下载 Apple 芯片 Mac 试用版](https://github.com/xh7cly/MailX/releases/tag/mailv-preview-2)

MailV 是由 xh7cly 独立维护的 [MailX](https://github.com/GuqierMcl/MailX) 社区分支，与上游官方版分开发行。

- **附件中心** 支持跨账号找文件。点右上角回形针，选择 PDF 后输入“发票”，打开匹配邮件即可保存附件。也可筛选表格、文档、图片和压缩包。检索范围限当前分组的本地索引。
- **专注收件** 一键折叠订阅与通知，随时切回完整列表。切换视图不会移动或删除邮件。
- **同步状态** 显示同步进度与异常，单账号可手动刷新。收信协议沿用上游实现。

## 试用

下载发布页中的 arm64 ZIP，解压后将 MailV.app 放进「应用程序」。试用版使用临时签名，未经 Apple 公证，macOS 可能阻止打开。建议保留原客户端，先试一个次要账号。默认数据目录和钥匙串服务独立，不会自动导入已有邮箱。已停用上游自动更新。

通用功能可参考[上游指南](https://mailxapp.com/zh-CN/docs/)，上游网站提供的是原版安装包。开启 AI 或 MCP 前请阅读[隐私说明](docs/guides/zh-CN/privacy.md)。

## 构建与署名

在配有 Xcode 的 Apple 芯片 Mac 上使用仓库指定的 Rust 和 Bun 版本，依次运行 `bun install --frozen-lockfile` 和 `bun run tauri build --bundles app`。本项目保留 [Apache 2.0 许可](LICENSE)、[原作者署名](NOTICE)及[上游品牌条款](TRADEMARKS.md)，采用独立的 V 形信封图标。
