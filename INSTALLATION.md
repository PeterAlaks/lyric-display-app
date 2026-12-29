# LyricDisplay Installation and Integration Guide

Install LyricDisplay, connect production outputs, and resolve common setup problems.

Version: 7.0.8

## Contents

- [Download and platform support](#download-and-platform-support)
- [Install on Windows](#install-on-windows)
- [Install on macOS](#install-on-macos)
- [Install on Linux](#install-on-linux)
- [First launch checklist](#first-launch-checklist)
- [Browser output URLs](#browser-output-urls)
- [OBS Studio](#obs-studio)
- [vMix, Wirecast, and other browser inputs](#vmix-wirecast-and-other-browser-inputs)
- [Networked outputs](#networked-outputs)
- [LyricDisplay Dock for OBS](#lyricdisplay-dock-for-obs)
- [NDI output](#ndi-output)
- [Mobile and web controllers](#mobile-and-web-controllers)
- [Loading and operating lyrics](#loading-and-operating-lyrics)
- [Troubleshooting](#troubleshooting)

## Download and Platform Support

Download LyricDisplay only from the [official website](https://lyricdisplay.app) or the [GitHub releases page](https://github.com/PeterAlaks/lyric-display-app/releases/latest). The application is free and does not require an account.

Current packages:

| Platform | Package |
| --- | --- |
| Windows 10/11, x64 | NSIS setup executable |
| macOS 13 Ventura or later, Apple Silicon | ARM64 DMG |
| macOS 13 Ventura or later, Intel | x64 DMG |
| Linux, x64 | AppImage |

Direct assets for this version:

- [Windows x64 installer](https://github.com/PeterAlaks/lyric-display-app/releases/download/v7.0.8/LyricDisplay-7.0.8-Windows-Setup.exe)
- [macOS Apple Silicon DMG](https://github.com/PeterAlaks/lyric-display-app/releases/download/v7.0.8/LyricDisplay-7.0.8-macOS-arm64.dmg)
- [macOS Intel DMG](https://github.com/PeterAlaks/lyric-display-app/releases/download/v7.0.8/LyricDisplay-7.0.8-macOS-x64.dmg)
- [Linux x64 AppImage](https://github.com/PeterAlaks/lyric-display-app/releases/download/v7.0.8/LyricDisplay-7.0.8-Linux.AppImage)

For a typical production workflow, 8 GB of RAM and a 1920×1080-capable display are a practical baseline. Multiple high-resolution video backgrounds, several browser sources, lyric video export, or NDI output benefit from more memory and GPU capacity. Wired Ethernet is strongly recommended when outputs or controllers run on other devices.

### Security and trust notes

Current release packages are distributed independently:

- Windows may show Microsoft Defender SmartScreen.
- macOS packages are not currently signed with an Apple Developer certificate and may be quarantined by Gatekeeper.
- Linux AppImages need executable permission before launch.

Only bypass a platform warning after confirming that the file came from `lyricdisplay.app` or `github.com/PeterAlaks/lyric-display-app` and that its name matches the selected release.

## Install on Windows

1. Download the Windows setup executable.
2. Open it.
3. If SmartScreen appears, select **More info**, verify the filename, then select **Run anyway**.
4. Leave **Allow LyricDisplay through Windows Firewall (recommended)** checked on the **Network access** step to let remote controls and displays connect. Approve the Windows administrator prompt if one appears.
5. Complete the installer wizard and launch LyricDisplay from the Start menu or desktop shortcut.

The package requests normal user-level execution. Windows may still request approval when writing to the selected installation directory or configuring the firewall. The firewall option adds inbound TCP and UDP rules for the installed LyricDisplay executable on private, public, and domain networks. If you uncheck it or decline administrator approval, installation continues, but you may need to allow network access manually.

Silent installs and automatic updates do not add firewall rules or request firewall approval; updates retain existing rules. Uninstall removes the rules created for that installation when administrator access is available. Existing block rules or organization policies may still prevent connections.

## Install on macOS

1. Download the DMG for Apple Silicon or Intel.
2. Open the DMG and drag `LyricDisplay.app` into **Applications**.
3. Try opening LyricDisplay from Applications.
4. If macOS reports that the app is damaged or cannot be verified, confirm the download source, open Terminal, and run:

```bash
xattr -cr /Applications/LyricDisplay.app
```

5. Open the app again. If necessary, Control-click or right-click it, select **Open**, then confirm.

The command removes the download quarantine attribute from this app. Repeat it after replacing LyricDisplay with a newly downloaded unsigned build if Gatekeeper quarantines the new copy.

## Install on Linux

1. Download the AppImage.
2. In a terminal, make it executable:

```bash
chmod +x LyricDisplay-*.AppImage
```

3. Run it:

```bash
./LyricDisplay-*.AppImage
```

Desktop integration varies by distribution. Keep the AppImage in a stable location before creating a launcher or menu entry.

## First Launch Checklist

1. Let LyricDisplay finish opening before adding browser sources; the local backend listens on port `4000` by default.
2. If the operating system asks about network access, allow private-network access only when using another computer, mobile controllers, or network integrations.
3. Load a lyric file or create a song.
4. Configure an output and open **Output > Preview Outputs**.
5. Enable **Display Output** and select a lyric line.
6. Before a live event, open **Tools > Production Readiness** and resolve any missing or stale output warnings.

LyricDisplay must remain running while browser sources, controllers, or NDI outputs are active.

## Browser Output URLs

Use these routes in software that accepts a web/browser source:

These examples use the default port, `4000`. Packaged-app users can choose another port under **Preferences > Advanced > Production Server Port**. Restart LyricDisplay after changing it, then replace `4000` in every URL and firewall rule with the selected port. The in-app guides and generated URLs update automatically after that restart.

| View | Local URL | Notes |
| --- | --- | --- |
| Output 1 | `http://localhost:4000/output1` | Default lyric output |
| Output 2 | `http://localhost:4000/output2` | Default lyric output |
| Output 3–6 | `http://localhost:4000/output3` ... `output6` | Add the custom output in LyricDisplay first |
| Stage | `http://localhost:4000/stage` | Confidence/stage display |
| Timer | `http://localhost:4000/time` | Dedicated timer/clock display |

Replace `localhost` with the LyricDisplay computer's LAN address when the receiving software runs on another device. Output and Stage views support transparent production layouts; the Timer view is intended as a full display.

## OBS Studio

### Recommended: OBS Source Creator

LyricDisplay can create or update the Browser Source through OBS WebSocket:

1. In OBS, open **Tools > WebSocket Server Settings**.
2. Enable the WebSocket server. The default port is `4455`; copy the password if authentication is enabled.
3. In LyricDisplay, open **Output > OBS Source Creator**.
4. Enter the OBS host, port, and password, then connect.
5. Select the scene and LyricDisplay output.
6. Choose transparent or full-screen mode, confirm the dimensions/transform, and select **Create or Update OBS Source**.

For OBS on the same computer, use host `127.0.0.1`. For OBS on another computer, use that computer's LAN address and allow OBS WebSocket through its private-network firewall.

### Manual Browser Source

1. In OBS, select the target scene and add a **Browser** source.
2. Enter an output URL, for example:

```text
http://localhost:4000/output1
```

3. Match the width and height to the OBS canvas, commonly `1920 × 1080`.
4. Use `30` FPS for normal lyric output unless the production requires otherwise.
5. Place the source above the video layers that it should overlay.

If **Shutdown source when not visible** is enabled, OBS reconnects the source when it becomes visible again. LyricDisplay sends the current state after reconnection, but verify this transition before a live event.

## vMix, Wirecast, and Other Browser Inputs

Add a Web Browser/Web Page input and use one of the [browser output URLs](#browser-output-urls). Match the input dimensions to the production canvas and use the application's overlay/layer controls to position it.

The in-app **Help > Integration Guide** provides platform-specific OBS, vMix, and Wirecast instructions and shows a detected network address. vMix integration is shown on Windows; Wirecast integration is shown on Windows and macOS.

## Networked Outputs

Use this setup when LyricDisplay and the receiving browser, OBS, or vMix instance are on different computers.

1. Connect both devices to the same trusted local network. Prefer wired Ethernet.
2. In LyricDisplay, open **Help > Integration Guide** to see the detected LAN address, or check the network settings on the LyricDisplay computer.
3. From the receiving computer, test backend health in a browser:

```text
http://<LYRICDISPLAY-IP>:4000/api/health
```

4. Use that address in the output URL:

```text
http://<LYRICDISPLAY-IP>:4000/output1
```

5. If the address changes after a restart, reserve the address in the router's DHCP settings or ask the network administrator for a stable address. This is safer than guessing and manually assigning an address that may conflict with another device.

### Firewall guidance

- Allow LyricDisplay on **private/trusted networks** when prompted.
- On Windows, use **Windows Defender Firewall > Allow an app through firewall** and select the installed LyricDisplay executable.
- Do not enable public-network access unless the production network and exposure are understood.
- The active server port (`4000` by default) must be reachable from devices that load LyricDisplay browser views or controllers.
- Client isolation/guest Wi-Fi can prevent devices on the same network name from communicating.

Do not expose the LyricDisplay server port directly to the public internet. Use LyricDisplay on a trusted LAN or through a deliberately secured network tunnel.

## LyricDisplay Dock for OBS

LyricDisplay Dock is a compact controller that runs inside OBS as a Custom Browser Dock. In Dock Mode, LyricDisplay runs in the background without its desktop window, and the dock controls the lyrics, setlist and output settings.

### Packaged application

1. Open **Tools > LyricDisplay Dock Setup** in LyricDisplay.
2. Copy the exact **LyricDisplay Dock URL** shown by the app.
3. In OBS, open **Docks > Custom Browser Docks** and paste that URL into one dock entry.
4. If Dock Mode is not running, select **Switch to Dock** in LyricDisplay or use the Windows Start menu shortcut where available.
5. The controller opens in the dock by itself once Dock Mode is running.
6. On Windows, enable **Preferences > Advanced > Start at Sign In** if Dock Mode should be available automatically after you sign in. The Microsoft Store version does not support this option.

Use the generated address rather than typing an installation path. It stays the same across updates and follows changes to the server port. Dock addresses set up with earlier versions keep working on the default port.

Switching between desktop and Dock Mode restarts LyricDisplay and keeps the current setlist. The outputs disconnect for a few seconds while it restarts, so switch before the service rather than during it.

Songs written in the dock are saved to `Documents/LyricDisplay/Lyrics`. Use the tray icon's menu to open the desktop application or quit Dock Mode. Opening LyricDisplay again while Dock Mode is running asks whether to switch.

MIDI and OSC control, NDI settings, full screen backgrounds and update checks need the desktop application.

### Development

1. Stop the normal Electron development session.
2. Run:

```bash
npm run electron-dev:headless
```

3. In OBS, open **Docks > Custom Browser Docks** and add the repository's `obs-dock.html` as a local file URL with `?mode=dev`, for example `file:///D:/path/to/lyric-display-app/obs-dock.html?mode=dev` on Windows.
4. The controller opens in the dock once the development Dock Mode is ready.

Do not run the normal and headless Electron development sessions at the same time; the single-instance/backend port protections will prevent a second runtime.

## NDI Output

NDI support uses a separately downloaded LyricDisplay companion rather than bundling it into the desktop installer.

1. In LyricDisplay, open **Output > NDI Preferences**.
2. Select **Download NDI Companion** and wait for download and extraction to complete.
3. If you already downloaded the latest official platform ZIP from the [LyricDisplay NDI releases](https://github.com/PeterAlaks/lyricdisplay-ndi/releases), select **Install from downloaded ZIP** or **Install or update from downloaded ZIP**. LyricDisplay stages the file in temporary storage and verifies it against the published checksum before replacing an existing Companion installation.
4. Launch the companion, or enable **Start with LyricDisplay**.
5. Open the NDI settings for each output or Stage view that should broadcast.
6. Enable the output, choose a unique source name, resolution, and frame rate. A source name change applies when you press Enter or leave the field. `1080p` at `30 fps` is recommended for lyrics.
7. Select that source in the NDI receiver, such as an NDI-enabled OBS or vMix input.

The companion status should progress through Installed, Running, and Ready. If no compatible companion asset is available for the current platform, the in-app download will report that condition.

Each output's NDI settings show a status badge: **Live**, **Degraded** (still sending, but the output is rendering below its target frame rate), or **No Signal**. Each enabled output renders in its own companion process, so a heavy output does not slow the others down, and an output that stops unexpectedly restarts on its own.

NDI outputs are rendered on the CPU. Above 1080p, animated transitions, kinetic text, and video backgrounds can fall well below the selected frame rate, so prefer 1080p and let the switcher scale it. Transparent areas are sent with straight (non-premultiplied) alpha, as the NDI format specifies; a receiver that expects premultiplied alpha may show lighter edges around text.

On Linux, NDI discovery also requires the Avahi client libraries and a running `avahi-daemon`. On Debian or Ubuntu, install `avahi-daemon`, `libavahi-common3`, and `libavahi-client3`, then enable the daemon before launching the companion.

NDI discovery normally expects devices to be on the same LAN. Firewall rules, VLAN boundaries, Wi-Fi client isolation, or blocked discovery traffic can prevent a receiver from seeing a source.

NDI is a trademark of Vizrt NDI AB. LyricDisplay is not affiliated with or endorsed by Vizrt NDI AB.

## Mobile and Web Controllers

1. Connect the phone/tablet and LyricDisplay computer to the same trusted local network.
2. In LyricDisplay, open **Tools > Connect Mobile Controller**.
3. Scan the QR code or open the displayed network URL.
4. Enter the six-digit join code.

The join code resets when LyricDisplay restarts. Controller permissions depend on the client role; remote lyric drafts still require desktop approval. If pairing fails, follow the [networked output](#networked-outputs) health and firewall checks first.

## Loading and Operating Lyrics

Supported lyric inputs:

| Format | Extension |
| --- | --- |
| LyricDisplay Song (structured) | `.ldsong` |
| Plain text | `.txt` |
| Timestamped LRC | `.lrc` |
| Markdown | `.md`, `.markdown` |
| Rich Text | `.rtf` |
| Word document | `.docx` |
| LyricDisplay setlist | `.ldset` |
| LyricDisplay schedule | `.ldsch` |

Open the built-in file navigator with **File > Load Lyrics** or `Ctrl/Cmd + O`. Search filenames, paths, and LDSONG/TXT/LRC lyric contents without leaving LyricDisplay. The navigator starts on recent files, supports Up/Down and Enter, and previews LDSONG/TXT/LRC files. Drag and drop remains available. Create a song with **File > New Lyrics File** or `Ctrl/Cmd + N`.

Your song list is saved between sessions and loaded while LyricDisplay starts, so every song is available as soon as the control panel opens. Folders are then checked in the background, and songs you add, edit, or delete on disk update in the navigator on their own.

**Finding a song by its lyrics.** Type any line you remember; capitals, accents, punctuation, and apostrophes do not matter, and a longer line is still found when one word is wrong. Titles that match come first, then songs with that line, then looser matches. Put words in "quotes" to require that exact phrase, or add `ext:lrc` to search one file type.

**Song library.** LyricDisplay keeps your songs in a library at `Documents\LyricDisplay\Lyrics` (`~/Documents/LyricDisplay/Lyrics` on macOS). It is created and indexed automatically on first launch, appears as **Library** in the navigator, and is the default home for new songs and for EasyWorship and PowerPoint imports. It lives in Documents so it survives **Reset app** and uninstalling, and is included in your normal Documents backups. You can still index up to 20 more folders of your own; the library does not count toward that limit and cannot be removed.

Saving a song opens a smaller in-app destination picker. It lists the current indexed song folder first when available, then the library and your other indexed folders; use Up/Down and Enter for a fast save. Choose **Save in different folder…** only when you want the operating system's Save As dialog.

### Creating and editing songs

**File > New Lyrics File** (`Ctrl/Cmd + N`) opens the **Structured** editor. Type the song section by section:

- **Enter** adds a line and **Shift + Enter** starts a new slide.
- **Ctrl/Cmd + T** adds a translation line and **Ctrl/Cmd + /** marks a stage-only note.
- Each line's role chip (Lyric, Translation, Stage only) can be clicked to change it.

To bring in lyrics copied from a website, press **Ctrl/Cmd + V** outside a field or use **Paste lyrics**. LyricDisplay lays them out once, using your parsing settings, so you can check and fix the sections, slides, and translations before saving. Pasting a few lines into a line field inserts them as written.

The side panel holds the song details used by Song Credits (writers, copyright, CCLI song number). It also sets the **Play order**, so a chorus written once can play several times, and shows a preview in Output 1's font. The **Song check** panel flags slides that may not fit on screen.

Structured songs are saved as **LyricDisplay Songs (.ldsong)**: plain text with the sections and slides written out, so they display identically on every computer. The format is documented in [docs/LDSONG_FORMAT.md](docs/LDSONG_FORMAT.md). Save can also export a plain `.txt`.

The **Structured / Classic** switch in the editor header moves your lyrics to the **Classic** text canvas, which saves `.txt` and `.lrc` files and is needed for LRC timing. LyricDisplay remembers which editor you prefer for new songs. **Edit Lyrics** opens a `.ldsong` song in the Structured editor and other files in the Classic canvas, so saving keeps their format. Switching a text song to Structured creates a new `.ldsong` beside the original, which is left unchanged.

EasyWorship and PowerPoint imports create `.ldsong` songs. EasyWorship songs keep their title, writers, copyright, administrator, and CCLI number. Each PowerPoint slide becomes one lyric slide.

In text files (.txt, .md, .rtf, .docx), lines wrapped in `[ ]`, `( )`, `< >`, or `{ }` can be recognized as translation/alternate lines and grouped with the preceding lyric line. Parsing, cleanup, capitalization, splitting, and grouping behavior can be adjusted in Preferences.

A song part written once can be repeated with a bare marker. After `[Chorus]`, `[Bridge]`, `[Pre-Chorus]`, `[Tag]`, `[Hook]`, or a numbered verse such as `[Verse 1]` has been written out, a later line containing only that marker repeats its words. `[Chorus 2]` and `[Chorus]` are kept separate when both are written out; a bare `[Chorus 2]` with no words of its own repeats the chorus.

Files imported from EasyWorship or PowerPoint begin with `# Title:`, `# Author:`, and `# Copyright:` lines. LyricDisplay reads a header block like this at the top of any TXT file as song information rather than lyrics. Recognized keys are Title, Author/Artist/Writer, Copyright, Administrator, CCLI Song Number, Album, and Year. LRC `[ti:]`, `[ar:]`, `[au:]`, and `[al:]` tags are read the same way.

For live operation:

- Select a line to send it to connected outputs. While the output is showing lyrics, the live line is marked in red with a **Live** label; when the output is off it is outlined and labelled **Cued**.
- Use Up/Down, Left/Right, or Page Up/Page Down for lyric navigation. Presentation clickers work without setup, and their blank-screen button (B or `.`) toggles the output like Spacebar.
- Press `Shift` with C, V, B, P, T, I, O, or E to jump to the next Chorus, Verse, Bridge, Pre-Chorus, Tag, Intro, Outro, or Ending. The section chips above the lyrics show each hotkey.
- The bar under the lyric list shows what is live, the next line, and the time of day.
- Use `Ctrl/Cmd + F` for search, and **Display Output** or Spacebar to show/hide the master lyric output.
- Use **Output > Sync Outputs** when a connected display needs the full current state resent.
- Open **Help > Keyboard Shortcuts** for the current complete shortcut list.
- To add songs to the setlist, choose **Add Files** and click each song you want. The songs you pick are listed on the right and stay there while you search or switch folders; remove one from that list at any time, then choose **Add songs** (`Ctrl/Cmd + Enter`). Shift-click picks a range, and **Browse computer…** adds files from outside your folders.
- Save a `.ldset` when the running order and song collection should be reused. A song can appear in a setlist more than once, for example as a reprise; the setlist manager numbers each entry and marks the one that is loaded. Next/previous song stops at the ends of the setlist instead of wrapping around.
- In the Timer module, open **Schedule** to paste or import an agenda, build timed or manual items, configure transitions and an ideal end time, then save it as `.ldsch` for reuse.

### Song credits and CCLI

Each output can show a small song-credits footer with the title, writers, copyright, CCLI song number, and your CCLI licence number.

1. Enter your licence number once in **Preferences > General > CCLI License Number**.
2. In an output's settings, set **Song Credits** to **First line**, **Last line**, **First & last**, or **Every line**. Expand it to change the position, size, colour, and opacity.

Credits come from the song's information: a header block at the top of the file, LRC tags, EasyWorship imports, or online providers. Check what a song carries with **Song Information** in the lyrics toolbar. Credits are off for every output until you turn them on.

### External control (OSC)

In addition to line, output, autoplay, setlist, clear, and sync addresses, `/lyricdisplay/section` with a string argument (`chorus`, `verse`, `bridge`, `pre-chorus`, `tag`, `intro`, `outro`, `ending`, or the letters C/V/B/P/T/I/O/E) jumps to the next section of that type. OSC and MIDI next/previous line now skip section-title lines when **Skip Section Titles with Arrow Keys** is on, matching the keyboard. The full address list is shown in **Preferences > External Control**.

## Troubleshooting

### LyricDisplay reports that its server port is in use

Only one process can use a server port at a time. Packaged builds reject an occupied port before saving it. If another application claims a previously saved port before the next launch, LyricDisplay offers to switch to an available recovery port and restart without removing application data. You can instead quit, close the conflicting application or service, and reopen LyricDisplay. Electron development keeps using port `4000`.

### Browser source is black, blank, or unavailable

- Confirm LyricDisplay is running and fully initialized.
- Open the exact output URL in a normal browser on the receiving computer.
- Confirm **Display Output** is enabled and a lyric line is selected.
- For Output 3–6, add/register the custom output in the control panel first.
- Refresh the browser source and confirm its dimensions.
- For a remote receiver, test `/api/health` and review private-network firewall access.

### Lyrics or styles are not updating

- Check the connection/shield indicator in LyricDisplay.
- Use **Output > Sync Outputs**.
- Refresh or recreate the browser source if it no longer reconnects.
- Open **Tools > Connection Diagnostics** to inspect client and socket state.
- Confirm that the settings are being changed on the same output route used by the receiver.

### OBS Source Creator cannot connect

- In OBS, enable **Tools > WebSocket Server Settings**.
- Confirm the host, port (normally `4455`), and password.
- Use `127.0.0.1` only when OBS is on the same computer.
- For remote OBS, allow OBS WebSocket through its private-network firewall.

### Mobile controller cannot pair

- Confirm both devices are on the same trusted LAN and not a guest/client-isolated network.
- Verify `http://<LYRICDISPLAY-IP>:4000/api/health` loads on the mobile device, replacing `4000` if a custom production port is configured.
- Request a fresh QR URL/join code after restarting LyricDisplay.
- Check the LyricDisplay computer's firewall access.

### NDI source is missing or stale

- Open **Output > NDI Preferences** and confirm Installed, Running, and Ready states.
- If installation fails, copy the persistent error message, stage, code, and hostname shown in NDI Preferences. These details distinguish release-metadata, download, checksum, extraction, and file-replacement failures.
- Confirm the intended output's NDI toggle is enabled and its source name is unique.
- Start with `1080p`/`30 fps`. If the output's badge shows **Degraded**, or NDI telemetry reports that animation is rendering below the target frame rate, lower that output's resolution or frame rate, or simplify heavy effects such as video backgrounds and blur transitions.
- Keep sender and receiver on the same LAN and check firewall/VLAN discovery restrictions.
- On Linux, confirm `avahi-daemon` is installed and running.
- Update the companion from the NDI Preferences page when an update is offered.

### macOS blocks the app

Confirm the download source, then repeat the [`xattr` installation step](#install-on-macos). Replacing the app with a new unsigned download can reapply quarantine.

### Performance issues

- Close unused preview/projection windows and browser sources.
- Avoid unnecessary high-resolution video backgrounds.
- Use 30 FPS for lyric sources unless higher motion fidelity is needed.
- Reduce NDI resolution/frame rate and review its telemetry.
- Use **Tools > Production Readiness** before the event.

### Collect diagnostics

- Open **Tools > Connection Diagnostics** for realtime client state.
- Open **Tools > Production Readiness** for output, projection, and NDI health.
- Enable **Preferences > Advanced > Debug Logging** only while reproducing a problem; logs can grow faster in this mode.
- Include the LyricDisplay version, operating system, output route, and exact reproduction steps in a [GitHub issue](https://github.com/PeterAlaks/lyric-display-app/issues).

For update rehearsal, schema compatibility, and known-good rollback procedures, see [Release migration and recovery](docs/RELEASE_RECOVERY.md).

## Support and Resources

- [Project website](https://lyricdisplay.app)
- [GitHub releases](https://github.com/PeterAlaks/lyric-display-app/releases)
- [Issues and feature requests](https://github.com/PeterAlaks/lyric-display-app/issues)
- [Source and contribution guide](https://github.com/PeterAlaks/lyric-display-app)
- [Video tutorial](https://drive.google.com/file/d/1fP4fSSWSNvSocI8fK7hktdJ7dY6xnCM-/view?usp=sharing)

Developed by Peter Alakembi with contributions from David Okaliwe and the LyricDisplay community.
