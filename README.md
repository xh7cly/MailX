<img src="branding/logo.svg" width="96" alt="MailV">

# MailV

[简体中文](README.zh-CN.md) · [Mac preview](https://github.com/xh7cly/MailX/releases/tag/mailv-preview-2)

An independent Apple Silicon mail client based on [MailX](https://github.com/GuqierMcl/MailX). This community fork is maintained by xh7cly and is not an official upstream release.

- Find messages with attachments across accounts in the current profile. Combine a filename with a PDF, spreadsheet, document, image or archive filter. Only locally indexed files can match these filters.
- Use the Focus toggle to collapse newsletters and notifications without moving or deleting mail.
- Inspect sync status and refresh a selected account. The original mail transport is unchanged.

## Trying the preview

Download the arm64 ZIP from Releases, unzip it and move MailV.app to Applications. This preview is ad hoc signed and has not been notarized by Apple. macOS may block it. Keep your current mail client and start with a secondary account. No accounts are imported automatically. The default data folder and credential service are separate from upstream. Automatic upstream updates are disabled.

The [upstream user guide](https://mailxapp.com/en/docs/) covers shared features. The upstream site distributes its own binaries. Review [privacy](docs/guides/en/privacy.md) before enabling optional AI integrations or MCP.

## Source and attribution

Use the pinned Rust and Bun versions, install dependencies with `bun install --frozen-lockfile`, then run `bun run tauri build --bundles app` on an Apple Silicon Mac with Xcode. See [LICENSE](LICENSE), [NOTICE](NOTICE) and the [upstream brand policy](TRADEMARKS.md). MailV uses a separate V and envelope design.
