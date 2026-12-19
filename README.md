<div align="center">
  <a href="https://github.com/0mamiis/lanettirr">
    <img src="docs/logo.png" alt="Lanettirr" width="112" height="112" />
  </a>

  <h1>Lanettirr</h1>

  <p>
    <strong>Self-hosted VOD, Live TV &amp; Streaming hub</strong> for <strong>Nuvio</strong>, <strong>CloudStream</strong> &amp; <strong>Stremio</strong>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Languages-46-0284c7?style=flat-square&logo=googletranslate&logoColor=white&labelColor=0f172a" alt="46 Languages" />
    <img src="https://img.shields.io/badge/Live_TV-Built--in-0d9488?style=flat-square&logo=kodi&logoColor=white&labelColor=0f172a" alt="Live TV" />
    <img src="https://img.shields.io/badge/Kick_%26_Twitch-Built--in-7c3aed?style=flat-square&logo=twitch&logoColor=white&labelColor=0f172a" alt="Kick &amp; Twitch" />
    <img src="https://img.shields.io/badge/MIX_Hub-Dub_Sync-db2777?style=flat-square&logo=ffmpeg&logoColor=white&labelColor=0f172a" alt="MIX Hub Dub Sync" />
    <img src="https://img.shields.io/badge/Torrent_%2B_Debrid-Optional-d97706?style=flat-square&logo=qbittorrent&logoColor=white&labelColor=0f172a" alt="Optional Torrent + Debrid" />
    <img src="https://img.shields.io/badge/Badges-218-e11d48?style=flat-square&logo=shieldsdotio&logoColor=white&labelColor=0f172a" alt="218 Badges" />
  </p>

  <p>
    <a href="https://github.com/0mamiis/lanettirr/releases/latest">
      <img src="https://img.shields.io/github/v/release/0mamiis/lanettirr?style=for-the-badge&logo=rocket&logoColor=white&label=Release&color=16a34a&labelColor=14532d" alt="Latest Release" />
    </a>
    <a href="https://github.com/0mamiis/lanettirr/releases/latest/download/Lanettirr-arm64-v8a.apk">
      <img src="https://img.shields.io/badge/Android_APK-16a34a?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
    </a>
    <a href="https://github.com/0mamiis/lanettirr/archive/refs/heads/main.zip">
      <img src="https://img.shields.io/badge/Download_ZIP-0284c7?style=for-the-badge&logo=files&logoColor=white" alt="Download ZIP" />
    </a>
    <a href="#quick-start">
      <img src="https://img.shields.io/badge/Quick_Start-d97706?style=for-the-badge&logo=lightning&logoColor=white" alt="Quick Start" />
    </a>
    <a href="#client-setup">
      <img src="https://img.shields.io/badge/Client_Setup-7c3aed?style=for-the-badge&logo=vlcmediaplayer&logoColor=white" alt="Client Setup" />
    </a>
    <a href="https://discord.gg/FSAVeeGHe">
      <img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord" />
    </a>
    <a href="https://t.me/+Aa-AmCLUCIo0ZDNk">
      <img src="https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white" alt="Telegram" />
    </a>
    <a href="https://buymeacoffee.com/lanettirr">
      <img src="https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Buy Me a Coffee" />
    </a>
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/showcase.jpg" alt="Lanettirr Web Config Panel and Nuvio Streams Showcase" width="100%" />
</p>

## Quick Start

### Highlights

- **All-in-One Android APK &amp; OTA Auto-Update (Android 7.0+ / Fire OS 6, 64-bit &amp; 32-bit TV Box)**: Bundled Node.js, FFmpeg, native CloudStream host, D-Pad remote navigation, auto-start on boot, and silent **SHA-256 verified OTA background updates** without reinstalling the APK (toggleable from the config panel).
- **MIX Hub &amp; Fake Dub Guard (On by Default)**: Live-syncs high-quality video with external dub audio, filters out fake dubs via audio waveform matching, and fails over within the same resolution.
- **Optional Torrent &amp; Debrid Support (Off by Default)**: Enable Torrentio, StremThru Torz, Meteor, Peerflix, TorrentsDB, Supreme, Knaben, YTS, and EZTV inline, in a separate Torrent Hub, or both — with minimum-seeder filtering and optional Debrid integration.
- **Global Catalogs, RPDB &amp; MDBList (On by Default)**: Supports Primary/Active/All language modes, Separate or Combined rows, Trending/Watch Next/Collections, Netflix/Disney+/Prime Video/Max/Apple TV+ &amp; local platforms, plus optional **RPDB poster ratings** and **MDBList** custom rows.
- **Live TV, Kick &amp; Twitch, and Custom M3U**: Multi-language Live TV channels, live **Kick &amp; Twitch** streams with previews across 46 languages, plus support for adding your own M3U URL or `.m3u` playlist.
- **Custom Repos, Stremio Addons, Smart DNS &amp; LAN Sync**: Add custom Nuvio, CS3, or **Stremio Addon** repos with live health checks, **Smart DNS (Cloudflare / Quad9 DoH)**, **Player Compatibility Filter** (Dolby Vision / HDR / Remux &amp; max GB), **Auto Failover Speed Test**, JSON export/import, and one-tap QR LAN sync.

![Android APK](https://img.shields.io/badge/Android_APK_(Recommended)-16a34a?style=for-the-badge&logo=android&logoColor=white)

No Termux, no terminal commands, and no manual dependencies required — Node.js, FFmpeg, and a native Android CloudStream host are all bundled inside the open-source APK (source in `android-app/`).

> **Video Setup Guide (Android APK):** [Watch on YouTube](https://youtu.be/02zg2T9uFfA)

1. Download and install [**Lanettirr-arm64-v8a.apk**](https://github.com/0mamiis/lanettirr/releases/latest/download/Lanettirr-arm64-v8a.apk) (64-bit phones &amp; modern TV Boxes) or [**Lanettirr-armeabi-v7a.apk**](https://github.com/0mamiis/lanettirr/releases/latest/download/Lanettirr-armeabi-v7a.apk) (32-bit Mi Box S / Mi Stick / Fire TV 4K / older TV Boxes — Android 7.0+ / Fire OS 6+).
2. Open **Lanettirr** — all 5 services start automatically and the config panel opens right inside the app.
3. Tap **Pil** (Battery) once if prompted to allow background playback.
4. For **Android TV Box** or another device on the same Wi-Fi, turn on **TV Box / Local Network (LAN)** in the Install tab (and tap **QR** to scan the link), or enable **Auto-start on boot** inside the app's **Log** menu.

![Windows](https://img.shields.io/badge/Windows-0284c7?style=for-the-badge)

1. Download via [**Download ZIP**](https://github.com/0mamiis/lanettirr/archive/refs/heads/main.zip) or `git clone` and extract.
2. Run `install.bat` → then `start.bat`.

![Linux](https://img.shields.io/badge/Linux-f59e0b?style=for-the-badge&logo=linux&logoColor=white)

```bash
curl -fsSL https://raw.githubusercontent.com/0mamiis/lanettirr/main/linux-install.sh | bash
```

> On `<= 768 MB` RAM boards (e.g. Raspberry Pi Zero 2 W), Java/CS3 is skipped automatically (`--no-cs3`) while Nuvio EN+TR hubs run in low-memory mode.

![Android Termux](https://img.shields.io/badge/Android_Termux-16a34a?style=for-the-badge&logo=android&logoColor=white)

> **Video Setup Guide (OLD - TERMUX):** [Watch on YouTube](https://youtu.be/BLeFO-JHLOQ)

1. Install [Termux](https://f-droid.org/packages/com.termux/) and [Termux:Widget](https://f-droid.org/packages/com.termux.widget/) from F-Droid.
2. Open **Termux** and update packages first (whenever output pauses to ask for confirmation, type `Y` and press **Enter**):

   ```bash
   apt update && apt full-upgrade
   ```

3. Run the installer:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/0mamiis/lanettirr/main/termux-install.sh | bash
   ```

4. When prompted at the end of installation, tap **Allow** on the battery optimization / background permission dialog.
5. Open Android **Settings → Apps**, search for **Termux**, and enable **Display over other apps** (required for Termux:Widget shortcuts).
6. Open your phone's **Widgets** menu, search for **Termux**, and place the **Termux:Widget** list widget on your home screen.
7. Tap **Lanettirr-Start** to start the bridge, **Lanettirr-Config** to open the config panel, **Lanettirr-Stop** to stop it, or **Lanettirr-Update** whenever you want to update manually.

## Client Setup

Open `http://127.0.0.1:17410/configure` (or tap **Lanettirr-Config** in the Android widget) to pick languages and save.

| Endpoint | URL |
| :--- | :--- |
| **Web Config Panel** | `http://127.0.0.1:17410/configure` |
| **Nuvio Plugins Repo** | `http://127.0.0.1:17410/saved/nuvio-repo/manifest.json` |
| **Nuvio Catalogs &amp; Live TV Addon** | `http://127.0.0.1:17410/saved/catalogs/manifest.json` |
| **Nuvio Fusion Badges** | `http://127.0.0.1:17410/badges.json` |
| **CloudStream (CS3) Repo** | `http://127.0.0.1:17410/saved/cs3/repo.json` |
| **Stremio Manifest** | `http://127.0.0.1:17410/saved/manifest.json` |
| **Health Check** | `http://127.0.0.1:17410/health` |

![Nuvio](https://img.shields.io/badge/Nuvio-7c3aed?style=for-the-badge&logo=vlcmediaplayer&logoColor=white)

1. **Settings → Media → Content &amp; Discovery → Plugins** → add `http://127.0.0.1:17410/saved/nuvio-repo/manifest.json`
2. Enable **Group plugin providers by repository**
3. *(Optional — Home Catalogs, Live TV &amp; Kick/Twitch)* **Addons** → add `http://127.0.0.1:17410/saved/catalogs/manifest.json`
4. *(Optional)* **Appearance → Layout → Streams → Fusion Badges URL** → `http://127.0.0.1:17410/badges.json`

![CloudStream CS3](https://img.shields.io/badge/CloudStream_CS3-d97706?style=for-the-badge&logo=kotlin&logoColor=white)

1. **Settings → Extensions → Add repository** → add `http://127.0.0.1:17410/saved/cs3/repo.json`
2. Install **Lanettirr**

*Includes VOD + Global Catalogs &amp; Platform Lists (`Lanettirr`) and built-in/M3U Live TV (`Lanettirr Live TV`) from a single install.*

![Stremio](https://img.shields.io/badge/Stremio-6366f1?style=for-the-badge&logo=stremio&logoColor=white)

Add `http://127.0.0.1:17410/saved/manifest.json`

*Includes streams, Global Catalogs &amp; Platform Lists, Live TV, and Kick/Twitch automatically from a single link.*

## Commands

| Action | Windows | Android (Termux) / Linux |
| :--- | :--- | :--- |
| **Start** | `start.bat` | `lanettirr-start`, `./start.sh`, or `Lanettirr-Start` widget |
| **Stop** | `stop.bat` | `lanettirr-stop`, `./stop.sh`, or `Lanettirr-Stop` widget |
| **Config UI** | `configure.bat` | `lanettirr-config` or `Lanettirr-Config` widget |
| **Update** | `update.bat` or UI **Update** button | `lanettirr-update`, `./update.sh`, `Lanettirr-Update` widget, or UI **Update** button |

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
- **Reinstalled Termux on Android**: Reboot your phone once before starting Lanettirr so leftover background processes from the previous Termux install release their ports, then tap `Lanettirr-Start`.
- **Incomplete setup**: Re-run `install.bat` (or the Termux install command); it skips existing files and installs anything missing.

</details>

## Community &amp; Support

<p>
  <a href="https://discord.gg/FSAVeeGHe"><img src="https://img.shields.io/badge/Discord-discord.gg%2FFSAVeeGHe-5865F2?style=for-the-badge&logo=discord&logoColor=white&labelColor=4338ca" alt="Discord" /></a>
  <a href="https://t.me/+Aa-AmCLUCIo0ZDNk"><img src="https://img.shields.io/badge/Telegram-Join_Group-26A5E4?style=for-the-badge&logo=telegram&logoColor=white&labelColor=0369a1" alt="Telegram" /></a>
  <a href="https://buymeacoffee.com/lanettirr"><img src="https://img.shields.io/badge/Buy_Me_a_Coffee-lanettirr-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black&labelColor=1e293b" alt="Buy Me a Coffee" /></a>
  <a href="https://github.com/0mamiis/lanettirr/releases/latest"><img src="https://img.shields.io/github/v/release/0mamiis/lanettirr?style=for-the-badge&logo=rocket&logoColor=white&label=Release&color=16a34a&labelColor=14532d" alt="Releases" /></a>
  <a href="https://github.com/0mamiis/lanettirr"><img src="https://img.shields.io/github/stars/0mamiis/lanettirr?style=for-the-badge&logo=github&logoColor=white&color=eab308&labelColor=1e293b" alt="GitHub Stars" /></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/Contributing-Guide-334155?style=for-the-badge&logo=github&logoColor=white&labelColor=0f172a" alt="Contributing" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/0mamiis/lanettirr?style=for-the-badge&logo=gnu&logoColor=white&color=475569&labelColor=1e293b" alt="GPL-3.0 License" /></a>
</p>

<details>
<summary>Support via USDT</summary>

| Network | Address |
| :--- | :--- |
| **X Layer** | `XKOde2f6fbcdace36d5ceebdf545e992d3036269259` |
| **Arbitrum One** | `0xde2f6fbcdace36d5ceebdf545e992d3036269259` |

</details>

<details>
<summary>Star History</summary>

<br />

<a href="https://www.star-history.com/#0mamiis/lanettirr&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date&theme=light" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=0mamiis/lanettirr&type=Date&theme=light" />
  </picture>
</a>

</details>

