# Fork notes

This repository is a fork of [Ayoub-Yone/Lucent](https://github.com/Ayoub-Yone/Lucent) (MIT),
maintained by [slueon](https://github.com/slueon).

## What differs from upstream

| Area | Upstream | This fork |
|---|---|---|
| Bundle identifier | `com.ayoubyone.lucent` | `com.slueon.lucent` |
| Update feed | `Ayoub-Yone/Lucent` releases | `slueon/Lucent` releases |
| Updater signing key | upstream key | this fork's own key (`~/.lucent-keys/lucent.key`) |
| Release CI | builds on tag, publishes | builds on tag, publishes as **draft** for review |
| Language list | 14 languages | 15, Vietnamese added |

The data folder `%APPDATA%\lucent` and the binary name `lucent.exe` are unchanged, so both
installs share settings. On first start the fork copies the upstream WebView2 profile
(`%LOCALAPPDATA%\com.ayoubyone.lucent\EBWebView\Default\Local Storage`) into its own
identifier's profile, so widget state is not lost when you switch binaries
(`src-tauri/src/storage/db.rs`, `migrate_legacy_data`).

## Secrets the release workflow needs

Add these in **Settings › Secrets and variables › Actions**:

| Secret | Value |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | the contents of `~/.lucent-keys/lucent.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | empty (the key was generated without a password) |

Never commit the private key. The public half is already in `src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`); an existing install only accepts an update signed by the matching private key.

## Building locally

```bash
npm ci
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run tauri build        # NSIS + MSI, in C:/BuildCache/lucent/release/bundle/
```

Requires Rust stable (MSVC) and the VS 2022 C++ Build Tools with a Windows SDK.

## Skipping the updater in a dev build

`src-tauri/src/updater.rs` returns early under `debug_assertions`, so `npm run tauri dev`
and `cargo build` never contact the update feed.
