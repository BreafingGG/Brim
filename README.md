# Brim

A desktop organizer for Windows 11: a notch panel, desktop widgets, app folders and a custom taskbar. Built with Tauri, Rust and React.

## Build

Needs Node.js, Rust (MSVC toolchain) and WebView2.

```
cd app
npm install
npm run tauri build
```

The tray icons and the Windows network menu in the dock rely on the classic taskbar (StartAllBack).
## Before you run it

Tested on one Windows 11 PC only. It hides desktop icons and can hide the taskbar while running, and switches audio devices through an undocumented Windows interface. The only internet requests are weather lookups to Open-Meteo (the city you choose).

MIT licensed.
