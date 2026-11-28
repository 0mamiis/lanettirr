# Contributing to Lanettirr

Thank you for your interest in contributing to **Lanettirr**! Before opening a pull request, please review these guidelines so reviews stay fast and smooth.

## 1. Discuss Large Changes First

For bug fixes and small improvements, feel free to open a PR directly.

For **new major features, UI redesigns, or architectural changes**, please open a GitHub Issue or discuss the idea on our [Discord server](https://discord.gg/FSAVeeGHe) first. This avoids duplicated effort and merge conflicts with ongoing work.

## 2. Keep Pull Requests Focused

- Submit **one feature or bug fix per PR**.
- Do not bundle unrelated changes (for example, a UI rewrite, new backend modules, and desktop wrappers) into a single PR.
- Explain **what** changed, **why** it is needed, and **how** you tested it. Include screenshots for UI changes.

## 3. Scope & Policy Rules

- **Torrent-free & SFW only**: Do not add torrent scrapers, P2P providers, or NSFW/adult sources.
- **No precompiled binaries**: Do not commit `.exe`, `.dll`, `.msi`, `.apk`, or other compiled binaries. Submit source code and build scripts instead.
- **No personal or runtime files**: Keep `.env`, `.runtime/`, `saved-config.json`, `blacklist.json`, logs, and local caches out of commits.
- **Do not alter project metadata**: Never modify donation addresses, `LICENSE`, or `THIRD_PARTY_NOTICES.md` unless explicitly discussed.

## 4. Cross-Platform & Updater Compatibility

Lanettirr supports **Windows**, **Android (Termux)**, and **Linux**.

- Core Node.js services (`mega-bridge/`, `trhub/`, `kraptor-bridge/`, `egress/`) must remain cross-platform.
- If you add a new runtime file under `mega-bridge/` or a user config file that must survive updates, update **both** `scripts/update.ps1` and `update.sh` (including Termux copy and protected-file lists).
- Keep user-facing scripts, logs, and default strings in **English**, and route `/configure` UI text through `mega-bridge/configure-i18n.js` (at minimum `en` and `tr`, with clean fallback to `en`).

## 5. Security Expectations

- `mega-bridge` can be exposed on a LAN (`MEGA_HOST=0.0.0.0`) or over a Cloudflare Tunnel. Do not add unauthenticated write endpoints that load arbitrary remote code, execute commands, or overwrite repo/plugin lists without strict origin/auth protection and URL validation.
- Keep proxy endpoints restricted via `isAllowedProxyUrl` to prevent SSRF.

## 6. Repository Layout

| Directory | Responsibility |
| :--- | :--- |
| `mega-bridge/` | Main HTTP server (port `17410`), `/configure` UI, Stremio/Nuvio/CS3 routes, stream proxy |
| `trhub/` | Turkish provider hub |
| `kraptor-bridge/` | Bridge and plugin worker runtime |
| `cs-host/` | CloudStream Java plugin host (`src/Host.java`) |
| `egress/` | Egress helper service |
| `scripts/` | Windows install, startup, stop, and update PowerShell scripts |

## 7. Verification Checklist

Before opening your PR, please verify:

- `node --check <file>` passes on every modified `.js` / `.mjs` file.
- If `mega-bridge/configure-ui.js` or `mega-bridge/configure-i18n.js` was modified, the rendered `/configure` HTML and its inline `<script>` compile without syntax errors and existing settings still load and save cleanly.
- `http://127.0.0.1:17410/health` returns HTTP `200` with your changes running.
- Existing Nuvio (`/saved/nuvio-repo/manifest.json`), CS3 (`/saved/cs3/repo.json`), and Stremio (`/saved/manifest.json`) endpoints still work without regression.

## License

By contributing to Lanettirr, you agree that your contributions will be licensed under the [GPL-3.0 License](LICENSE).
