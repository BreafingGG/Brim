# Brim

A desktop organizer for Windows 11: a notch panel, desktop widgets, app folders and a custom taskbar. Built with Tauri, Rust and React.

## Download

**[Download Brim-setup.exe](https://github.com/BreafingGG/Brim/raw/main/download/Brim-setup.exe)** (Windows 11, no admin rights needed)

The installer is not code-signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**, only if you trust this download. Brim starts with Windows; you can turn that off in Settings.

SHA256: `2961B7BE923BDA08C91D2C076CD9585E2886ED16737927F62744B8D436E9AD2D`

## Screenshots

![Desktop](docs/screenshots/1-desktop.png)
![Notch panel](docs/screenshots/2-notch-panel.png)
![App folder](docs/screenshots/3-app-folder.png)
![Themes](docs/screenshots/4-themes.png)
![Setup](docs/screenshots/5-setup-wizard.png)

## Build

Needs Node.js, Rust (MSVC toolchain) and WebView2.

```
cd app
npm install
npm run tauri build
```

The tray icons and the Windows network menu in the dock rely on the classic taskbar (StartAllBack).
## Before you run it

Brim starts with Windows by default (turn it off in Settings > General).

Tested on one Windows 11 PC only. It hides desktop icons and can hide the taskbar while running, and switches audio devices through an undocumented Windows interface. The only internet requests are weather lookups to Open-Meteo (the city you choose).

MIT licensed.
