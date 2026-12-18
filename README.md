# Brim

A desktop organizer for Windows 11: a notch panel, desktop widgets, app folders and a custom taskbar. Built with Tauri, Rust and React.

## Download

**[Download Brim-setup.exe](https://github.com/BreafingGG/Brim/raw/main/download/Brim-setup.exe)** (Windows 11, no admin rights needed)

The installer is not code-signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**, only if you trust this download. Brim starts with Windows; you can turn that off in Settings.

SHA256: `57CF98F8D1E2ABB33F2E72756CCC0982FAAF090826DCAD373A053D59A14715B0`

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
