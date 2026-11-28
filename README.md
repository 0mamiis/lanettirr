<div align="center">
  <a href="https://github.com/0mamiis/lanettirr">
    <img src="docs/logo.png" alt="Lanettirr" width="112" height="112" />
  </a>

  <h1>Lanettirr</h1>

  <p>
    Self-hosted, torrent-free VOD hub across <strong>48 languages</strong> for <strong>Nuvio</strong>, <strong>CloudStream</strong>, and <strong>Stremio</strong>.<br />
    Real <code>ffprobe</code> stream verification, automatic failover, and custom badges.
  </p>

  <p>
    <a href="https://github.com/0mamiis/lanettirr/releases/latest">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/release/0mamiis/lanettirr.svg?variant=outline&label=Release&logo=lu:Tag&mode=dark" />
        <source media="(prefers-color-scheme: light)" srcset="https://shieldcn.dev/github/release/0mamiis/lanettirr.svg?variant=outline&label=Release&logo=lu:Tag&mode=light" />
        <img src="https://shieldcn.dev/github/release/0mamiis/lanettirr.svg?variant=outline&label=Release&logo=lu:Tag&mode=dark" alt="Latest Release" height="32" />
      </picture>
    </a>&nbsp;
    <a href="#quick-start">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Quick%20Start.svg?variant=outline&logo=lu:Zap&mode=dark" />
        <source media="(prefers-color-scheme: light)" srcset="https://shieldcn.dev/badge/Quick%20Start.svg?variant=outline&logo=lu:Zap&mode=light" />
        <img src="https://shieldcn.dev/badge/Quick%20Start.svg?variant=outline&logo=lu:Zap&mode=dark" alt="Quick Start" height="32" />
      </picture>
    </a>&nbsp;
    <a href="#client-setup">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Client%20Setup.svg?variant=outline&logo=lu:Tv&mode=dark" />
        <source media="(prefers-color-scheme: light)" srcset="https://shieldcn.dev/badge/Client%20Setup.svg?variant=outline&logo=lu:Tv&mode=light" />
        <img src="https://shieldcn.dev/badge/Client%20Setup.svg?variant=outline&logo=lu:Tv&mode=dark" alt="Client Setup" height="32" />
      </picture>
    </a>&nbsp;
    <a href="https://discord.gg/FSAVeeGHe">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Discord.svg?variant=outline&logo=discord&logoColor=5865F2&mode=dark" />
        <source media="(prefers-color-scheme: light)" srcset="https://shieldcn.dev/badge/Discord.svg?variant=outline&logo=discord&logoColor=5865F2&mode=light" />
        <img src="https://shieldcn.dev/badge/Discord.svg?variant=outline&logo=discord&logoColor=5865F2&mode=dark" alt="Discord" height="32" />
      </picture>
    </a>&nbsp;
    <a href="CONTRIBUTING.md">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Contributing.svg?variant=outline&logo=lu:GitPullRequest&mode=dark" />
        <source media="(prefers-color-scheme: light)" srcset="https://shieldcn.dev/badge/Contributing.svg?variant=outline&logo=lu:GitPullRequest&mode=light" />
        <img src="https://shieldcn.dev/badge/Contributing.svg?variant=outline&logo=lu:GitPullRequest&mode=dark" alt="Contributing" height="32" />
      </picture>
    </a>
  </p>
</div>

<br />

<p align="center">
  <img src="docs/screenshots/nuvio-streams-4k.png" alt="4K HDR10 streams with ffprobe badges in Nuvio" width="100%" />
</p>

## Features

- **48 Languages, Zero Torrents** — Combines 193+ Turkish sources, 154+ deduplicated English sources, and 125+ multi-language Nuvio & CloudStream repositories focused exclusively on direct VOD streams.
- **Real `ffprobe` Verification** — Measures actual resolution, bitrate (`Mbps`), latency (`ms`), codecs, HDR/Dolby Vision, container, and verified dub/audio tracks on clean 2-line stream cards.
- **Auto Failover & Direct Downloads** — Broken or timed-out sources are blacklisted and skipped automatically; the built-in proxy supports `HEAD` and `Range` (`206`) requests for direct downloads.
- **48-Language Web Panel (`/configure`)** — Drag-and-drop language priority, per-repo/provider toggles, resolution caps, custom sorting (default: **Quality → Bitrate → Speed → Dub**), blacklist management, and one-click updates.
- **Native App Support** — Ready out of the box for **Nuvio** (with a custom 220-badge `/badges.json`), **CloudStream (CS3)** (dynamic `.cs3` packaging), and **Stremio**.

## Interface

<p align="center">
  <img src="docs/screenshots/configure-languages.png" alt="Web Config Panel — Languages and Install Links" width="100%" />
  <br />
  <sub>Web Config Panel (<code>/configure</code>) — language priority, repository toggles, and one-click install links</sub>
</p>

<details>
<summary>More screenshots — Multi-Hub streams, installed plugins, sorting &amp; failover</summary>

<br />

<p align="center">
  <img src="docs/screenshots/nuvio-streams-multihub.png" alt="Multi-Hub Streams (TR / EN / RU)" width="100%" />
  <br />
  <sub>Multi-Hub streams across TR, EN, and RU</sub>
</p>

<p align="center">
  <img src="docs/screenshots/nuvio-plugins.png" alt="Nuvio Installed Plugins" width="100%" />
  <br />
  <sub>Installed Lanettirr hubs in Nuvio</sub>
</p>

<p align="center">
  <img src="docs/screenshots/configure-sorting.png" alt="Qualities, Limits and Sorting" width="100%" />
  <br />
  <sub>Quality limits and custom sorting rules</sub>
</p>

<p align="center">
  <img src="docs/screenshots/configure-failover-blacklist.png" alt="Hub Order, Auto-Failover and Blacklist Management" width="100%" />
  <br />
  <sub>Hub order, auto-failover, and blacklist management</sub>
</p>

</details>

## Quick Start

### Windows

1. Download the repository (**Code → Download ZIP**) or clone it, then extract it to a folder.
2. Run `install.bat` to install Node.js, Java 21, FFmpeg/`ffprobe`, npm packages, and `cs-host-deps.zip`.
3. Run `start.bat` and wait until all services report `READY`.

> [!NOTE]
> If Windows SmartScreen warns on `.bat` files, click **More info → Run anyway**.

### Android (Termux)

Install [Termux](https://f-droid.org/packages/com.termux/) from F-Droid (and optionally [Termux:Widget](https://f-droid.org/packages/com.termux.widget/) for home-screen shortcuts), then run:

```bash
curl -fsSL https://raw.githubusercontent.com/0mamiis/lanettirr/main/termux-install.sh | bash
```

This installs dependencies into `~/lanettirr`, sets up `cs-host-deps.zip`, creates Termux:Widget shortcuts and CLI commands (`lanettirr-start`, `lanettirr-stop`, `lanettirr-config`, `lanettirr-update`), and starts the hub on `127.0.0.1:17410`.

## Client Setup

Open `http://127.0.0.1:17410/configure` in your browser, choose your languages, sorting, and filters, then save.

| Endpoint | URL |
| :--- | :--- |
| **Web Config Panel** | `http://127.0.0.1:17410/configure` |
| **Nuvio Plugins Repo** | `http://127.0.0.1:17410/saved/nuvio-repo/manifest.json` |
| **Nuvio Fusion Badges** | `http://127.0.0.1:17410/badges.json` |
| **CloudStream (CS3) Repo** | `http://127.0.0.1:17410/saved/cs3/repo.json` |
| **Stremio Manifest** | `http://127.0.0.1:17410/saved/manifest.json` |
| **Health Check** | `http://127.0.0.1:17410/health` |

### Nuvio

1. Open **Settings → Media → Content & Discovery → Plugins** and add `http://127.0.0.1:17410/saved/nuvio-repo/manifest.json`.
2. Enable **Group plugin providers by repository** on the same screen.
3. *(Recommended)* Set **Appearance → Layout → Streams → Fusion Badges URL** to `http://127.0.0.1:17410/badges.json` so badges display in **Quality → Language/Dub → Container → HDR → Codec** order.

### CloudStream (CS3)

1. Open **Settings → Extensions → Add repository** and add `http://127.0.0.1:17410/saved/cs3/repo.json` (or use **Open in CloudStream** inside `/configure`).
2. Install the **Lanettirr** extension. Changes saved in `/configure` apply automatically without reinstalling.

### Stremio

Add `http://127.0.0.1:17410/saved/manifest.json` as a custom addon URL in Stremio or any compatible client.

## Commands

| Action | Windows | Android (Termux) / Linux |
| :--- | :--- | :--- |
| **Start** | `start.bat` | `lanettirr-start` or `./start.sh` |
| **Stop** | `stop.bat` | `lanettirr-stop` or `./stop.sh` |
| **Config UI** | `configure.bat` | `lanettirr-config` or `Lanettirr-Config` widget |
| **Update** | `update.bat` or UI **Update** button | `lanettirr-update`, `./update.sh`, or UI **Update** button |

> [!TIP]
> User data (`saved-config.json`, `blacklist.json`, `.env`) is preserved automatically during updates. To start silently on Windows login, place a shortcut to `scripts/start-hidden.vbs` in `shell:startup`.

<details>
<summary>Optional: Remote access via Cloudflare Tunnel</summary>

1. Copy `.env.example` to `.env` and set `ENABLE_TUNNEL=1`.
2. Install `cloudflared` (Windows: `winget install Cloudflare.cloudflared`) and restart with `start.bat`.
3. Read the generated URL from `.runtime/tunnel-url.txt`. All endpoints work over the tunnel URL.

</details>

<details>
<summary>Troubleshooting</summary>

- **No streams showing**: Check `http://127.0.0.1:17410/health`. After config changes or updates, restart services (`stop.bat` then `start.bat`) and refresh plugins.
- **Missing Mbps or codec badges**: Make sure `ffprobe` is installed (re-run `install.bat`, or set `FFPROBE_PATH` / `MEGA_FFPROBE` in `.env`).
- **Port conflict (`7100` or `17410`)**: Run `stop.bat` (or `./stop.sh`) first to clear leftover processes, then start again.
- **Incomplete setup**: Re-run `install.bat` (or the Termux install command); it skips existing files and installs anything missing.

</details>

## Community & Support

- **Discord** — Join [discord.gg/FSAVeeGHe](https://discord.gg/FSAVeeGHe) for updates, support, and discussion.
- **Contributing** — Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

If you find Lanettirr useful, you can support the project via USDT:

| Network | Address |
| :--- | :--- |
| **X Layer** | `XKOde2f6fbcdace36d5ceebdf545e992d3036269259` |
| **Tron (TRC20)** | `TNxCAUc1EJvRvAmEAVK5iAKrJBXp6MuJsA` |

<details>
<summary>Star History</summary>

<br />

<a href="https://www.star-history.com/#0mamiis/lanettirr&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date" />
  </picture>
</a>

</details>

## License

Licensed under [GPL-3.0](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party notices.
