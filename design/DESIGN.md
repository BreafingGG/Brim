# Brim — design spec

**Brim** is a Windows 11 desktop organizer. The name comes from the strip at the top edge of the screen where the notch sits. Do not use the reference product's name, logo, wallpapers or icon art anywhere, and keep it out of sample data too: no third-party watermarks on album art.

Tokens are in `design/tokens.css`. Use `var(--…)` everywhere and no hard-coded colours. The visual reference is `design/mockup.html`.

---

## 0. Global rules

- **Font:** `"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`. Display numbers use `"Segoe UI Variable Display"`. Every number uses `font-variant-numeric: tabular-nums`.
- **Type scale (px / weight):**
  - `--fs-cap` 11/500 for card titles and meta, colour `--text-2`
  - `--fs-sm` 12/400
  - `--fs-body` 13/400
  - `--fs-md` 15/600 for track title and names
  - `--fs-lg` 20/600
  - `--fs-xl` 30/600 for big percentages
  - `--fs-2xl` 44/600
  - `--fs-hero` 76/600 for the digital clock
- **Icons:** 1.6px stroke line icons, round caps, drawn on a 24-unit grid. Shown at 16px in cards, 18px in tabs, 20px in the pill. Use one icon set only: our own inline SVGs, or Lucide (ISC), which is acceptable.
- **Spacing:** 4px base, so 4 / 8 / 12 / 16 / 20 / 24.
- **Radii:**
  - pill bottom: `--r-pill` 18
  - panel: `--r-panel` 22
  - card: `--r-card` 14
  - control: `--r-ctl` 8
  - widget: `--r-widget` 20
  - tile: `--r-tile` 18
- **Motion:** `--ease-out` cubic-bezier(.2,.8,.2,1). Spring for snapping is `--ease-spring` cubic-bezier(.34,1.4,.5,1). Durations are 120 for hover, 220 for state changes, 320 for expand/collapse and 260 for snap. Honour `prefers-reduced-motion` by replacing size and position animation with a 120ms opacity fade.
- **Hover/press for every interactive element:**
  - hover: background `--fill-hover`
  - press: `--fill-press` plus `scale(.97)`
  - focus-visible: 2px `--accent` ring with 2px offset
  - disabled: opacity .38 and no hover
- **Unavailable data (applies to the real app):** never invent a value.
  - Show `—` in place of the number. Add a small caption "Unavailable" in `--text-3`, and a tooltip giving the reason ("Needs admin", "Sensor not exposed", "No battery").
  - A card whose source is missing entirely shows the **card empty state**: centred 20px icon in `--text-3`, one line in `--text-2`, and an optional text button in `--accent`.
- **Loading:** a 1.2s shimmer over `--fill-1` placeholder bars, shown for at most 2s. After that, switch to the unavailable state.

---

## 1. Notch (one per monitor, top-centre, always on top, no focus)

### 1.1 Window and hit-testing
- Make a transparent, borderless, non-activating window (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | topmost), **800 x 680** CSS px. Its top edge sits at the monitor's top. Centre it on the monitor's work-area X.
- Hit-testing: only the visible shape (pill, or panel plus tray) receives the mouse. Everywhere else is click-through. Toggle ignore-cursor-events from the shape's bounding rect. Poll the cursor at 30 Hz, or use a region.
- The window never takes keyboard focus. The single exception: clicking *inside* the Search tab's input or a sticky field focuses it on purpose. Pressing Esc, or the panel collapsing, gives focus back to the previous foreground window.

### 1.2 Collapsed pill
- Shape:
  - Solid `--notch-bg` (#000) in both themes.
  - Flat top that touches the screen edge.
  - Bottom corners use radius `--r-pill`.
  - Two 10px inverse "shoulder" fillets join it to the screen edge. Draw them with SVG/mask so it reads as hardware.
- Size: height **36**. Width is fitted to content: min 200, max 460. Horizontal padding is 14, gap 10.
- Width and content change by morphing: width animates 320ms `--ease-out`, the old content fades out over 100ms, and the new content fades in and slides up 4px over 160ms.
- **Activities, highest priority first.** Only one is shown at a time. Transient ones go back to the next activity when their time runs out.

| # | Activity | Left | Centre | Right | Lifetime |
|---|---|---|---|---|---|
| 1 | Download in progress | down-arrow icon | file name (ellipsis, max 200) | `45%` + 2px progress line along the pill's bottom inner edge in `--accent` | while active |
| 2 | Download done | check icon in `--ok` | file name / "Downloaded" (2 lines, pill grows to 56 high) | — | 4s, click opens folder |
| 3 | Meeting soon (≤10 min) | calendar icon | event title | "in 3 min" `--text-2` | until start + 5 min |
| 4 | Output switched | device icon | device name | "Now playing here" `--text-2` | 2.5s |
| 5 | Device connected / disconnected | device icon | device name | "Connected" / "Disconnected" `--text-2` | 3s |
| 6 | Volume changing | speaker icon (muted variant at 0) | 120px bar (track `--fill-2`, fill `--text-1`) | `42%` | 1.5s after the last change |
| 7 | Music playing | 22px rounded art (r 6) | title | 4-bar equaliser in `--accent`, animated 900ms. Freezes flat when paused. | while a session is playing or paused for <30s |
| 8 | Stashed items | tray icon | "3 items" | "Stashed" `--text-2` | while stash > 0 |
| 9 | Idle | weather glyph + `18°` | (flex space) | clock `14:48` | default |

- Idle with weather unavailable: show the clock only, and the pill is 200 wide.
- "Hide when idle" setting: shrinks the pill to 120 x 6 with radius 0 0 6 6. Hovering restores it.
- Interaction:
  - Hover the pill for 180ms: it grows by 4px in height (affordance).
  - Click, or hover for 450ms (setting "Open on hover", default on): expand.
  - Wheel over the pill: change master volume ±2. This shows activity 6.
  - Middle-click: play/pause.

### 1.3 Expanded panel
- **760 wide**. Height fits content, max 600, and the content scrolls inside with a thin 4px scrollbar. Shape: `--notch-bg`, top flat, bottom radius `--r-panel`, same shoulders as the pill. Padding 12.
- Expand animation (320ms): the pill rect morphs to the panel rect (width first, height trailing by 40ms). Content fades in at 120ms.
- Collapse: pointer outside the panel for 500ms (not pinned), or Esc, or click outside. Collapse is the reverse animation, 260ms.
- **Header (row height 40):**
  - Left: tabs. Each tab is a 34x34 icon button. The active tab becomes a pill with icon + label (`Now`) on `--fill-2`, radius 17, padding 0 12.
  - Tabs, in order: **Now** (clock), **Stash** (tray), **Clipboard** (clipboard), **Search** (magnifier), **Performance** (gauge).
  - Right: **Pin** (pushpin, outline/filled; filled = stays open), then **Settings** (gear, opens the settings window).
- **Body grid:** 4 columns of 177, gap 10, `grid-auto-rows: 150px`. Cards are **wide** (2 cols, 364) or **narrow** (1 col, 177). Use `grid-auto-flow: dense`.

### 1.4 Card anatomy
- Background `--card-bg` (#1C232C, a cool slate). Radius `--r-card`, padding 14, no border.
- Header row, height 18: 16px icon in `--text-2` + title `--fs-cap` in `--text-2`. Right side holds a meta value (`6 items`, `Last hour`, `100%`).
- Hover: background `--card-bg-hover`. Card-level actions (⋯) appear at top-right in edit mode only.

### 1.5 "Now" cards (default order)
1. **Media** (wide)
   - Layout: 56px art (r 10), title `--fs-md`, artist `--fs-body` `--text-2`. On the right are three 32px buttons: previous, play/pause, next.
   - Bottom: elapsed time, seek bar, total time.
   - Seek bar: 4px track `--fill-2`, fill `--text-1`. On hover it becomes 6px and shows a 12px thumb. Dragging seeks, if the session allows seeking.
   - The art is the session thumbnail. If there is none, show a generated tile: an `--accent`-tinted gradient with a note glyph.
   - States:
     - *Nothing playing*: card empty state "Nothing playing" with buttons disabled.
     - *Session can't seek*: the bar is visible but has no thumb.
     - Show the source app's name under the artist in `--text-3` 11px, e.g. "Spotify".
2. **Sound** (wide). This contains the **output picker**.
   - Header: icon for the current device type + device name; on the right `100%`.
   - Slider: track 4px `--fill-2`, fill `--text-1`, thumb 14px white. Wheel adjusts ±2. While dragging, the % updates live.
   - Bottom row has three 36x36 toggle buttons, radius 10:
     - **Mic**: when on (unmuted) it is filled `--accent` with a dark glyph. When muted it is `--fill-2` with a slash glyph.
     - **Output mute**: same styling.
     - **Output picker button** at the far right: `--fill-2`, with a speaker+list glyph and a 14px chevron.
   - Output picker (opens from the picker button):
     - A sheet opens directly below the Sound card, 4px gap, aligned to its left edge, and overlays the cards below it. Width = card width (364), max height 300, `--card-bg-raised`, radius 14, shadow `--shadow-pop`. Animation: 220ms, scaleY .96 to 1, origin top, with fade.
     - Title "Output" (`--fs-cap`), and on the right "Sound settings ↗". That link opens `ms-settings:sound`.
     - Rows: 44 high, radius 10, padding 0 10.
       - Device-type icon: speakers, headphones, headset, monitor/HDMI, Bluetooth, USB DAC; this comes from the endpoint form factor.
       - Name `--fs-body`.
       - Second line `--text-3` 11px for the connection ("Bluetooth", "Realtek", "HDMI · LG").
       - Right side: a radio dot. The current default is a filled `--accent` dot plus the row on `--fill-1`.
     - Row states:
       - hover `--fill-hover`
       - *switching*: 14px spinner replaces the dot and the other rows are disabled. Time out after 3s.
       - *failed*: the row shakes 4px twice and shows an inline `--danger` caption: "Couldn't switch, still on Speakers"
       - *done*: the sheet closes after 300ms, the header updates, and pill activity 4 is shown.
     - Keyboard (only when the panel is focused through Search): ↑/↓, Enter.
     - Empty: "No output devices found". Backend unavailable: "Output switching unavailable on this PC" with the rows read-only.
     - Only active endpoints are listed. Disabled or unplugged endpoints are hidden.
   - Quick switch: clicking the device name in the header cycles to the next device. Make this configurable (default off).
3. **Connected devices** (wide)
   - Header: "Connected devices", meta "6 items". Two-column list, rows 30 high: icon, name, then on the right a status.
   - Status is either a battery glyph + `85%` or a single glyph. The battery glyph fill turns `--warn` ≤20% and `--danger` ≤10%.
   - Single glyphs: Wi-Fi/wireless, plug (wired), moon (asleep/idle).
   - Up to 6 rows. If there are more, the last one reads "+3 more".
   - Empty: "No connected devices". If battery can't be read: show the status glyph only, never a fake %.
4. **Network usage** (wide)
   - Header meta "Last hour".
   - Segmented bar, 6px, 2px gaps between segments: first segment `--text-1`, second `--text-2`, rest `--text-3`.
   - 3 rows: dot, app name, %, bytes.
   - Fallback when per-app data is unavailable: the title stays the same. Two big figures, ↓ `12.4 MB/s` and ↑ `1.1 MB/s`, with a 60s sparkline. Add the caption "Per-app usage unavailable".
5. **Weather** (wide)
   - Left block (width 96): 22px glyph + `--fs-xl` temp, condition, `lo° / hi°`.
   - Right: 6 day-columns with day name `--fs-cap`, 16px glyph, hi, and lo in `--text-2`.
   - Empty: "Set your city" button, which opens Settings > Weather. Offline: show the last data with the caption "Updated 2 h ago". After 24h, switch to the unavailable state.
6. **GPU** (narrow)
   - `--fs-xl` value + small `%`. The sparkline (60 samples, 1.5px stroke `--text-1`) sits to the right of the value.
   - Bottom: `VRAM 19%`, `Temperature 42°`.
   - Any value that can't be read: `—`.
7. **CPU** (narrow): the same layout as GPU, with `Clock speed 5.0 GHz` and `Temperature 52°` (temperature is often unavailable, so show `—`).
8. **System** (wide)
   - 2x2 grid of meters: CPU, GPU, Memory, Temperature. Each has a label on the left, value on the right, and a 4px bar below.
   - The bar is `--text-1` on `--fill-2`. It turns `--warn` at ≥85%.

### 1.6 "Add items" tray (customise)
- Open it from ⋯ > "Customise" on any card, or right-click the panel background. While it is open, the panel enters **edit mode**:
  - Cards wiggle 1° at 2Hz. Under reduced motion they show a dashed outline instead.
  - Each card shows a 20px × remove badge at top-left.
  - Cards are draggable. Dropping reflows the grid over 260ms with `--ease-spring`.
- The tray is a separate rounded bar attached **under** the panel with an 8px gap.
  - 760 wide, 96 high, `--tray-bg` (glass over the wallpaper), radius 20.
  - Tiles are 132 x 76, radius 14, `--fill-1`, with an icon above the label.
  - Close × at top-right.
- Tray tiles:
  - **Blank panel** (narrow spacer)
  - **AI tasks**
  - **Next event**
  - **Downloads**
  - **Battery**
  - **Network**
  - **Memory**
  - **Output devices** (standalone picker card, so the picker can live outside Sound)
  - Plus any default card that has been removed.
- Click or drag a tile into the grid to add it. A tile that is already placed shows a check and is dimmed.
- Add-on cards:
  - **AI tasks**: the source isn't defined yet. Ship it as the empty state "No task source connected" and fake nothing.
  - **Next event**: title, time, and relative countdown. Empty: "No upcoming events" / "Calendar not connected".
  - **Downloads**: the last 3 files from the Downloads folder, each with an icon, name and size. In-progress (.crdownload/.part) files show a progress bar. Clicking opens the file and right-click shows its folder. Empty: "No recent downloads".
  - **Battery**: % ring + "2 h 10 m left" / "Charging". Desktop: "No battery". Hide it from the tray if there is no battery at all.
  - **Network** (narrow): ↓/↑ rates + adapter name.
  - **Memory** (narrow): `39%`, `12.4 / 32 GB` and a sparkline.
- Persist the order and the set per monitor. A "Same on all monitors" toggle defaults to on.

### 1.7 Other tabs (same panel frame)
- **Stash**
  - A drop zone (dashed 1.5px `--line-2`, radius 14). While dragging over it, the border turns `--accent` and the background `--accent-weak`.
  - Stashed files appear as 96x96 chips: thumbnail/icon plus a 2-line name. Drag a chip out to move or copy it; hover shows an ×.
  - Header actions: "Clear all", "Open all".
  - Empty: tray icon + "Drop files here to keep them handy".
  - Stash holds references only and never moves or deletes the source file.
- **Clipboard**
  - The list keeps the last 50 items captured while the app runs. Text items are 2-line previews; images appear as 48px thumbnails.
  - Rows are 52 high. Click copies the item back and collapses the panel. Each row has a hover pin, and hover × deletes the entry from history.
  - Filter chips: All / Text / Images / Pinned.
  - Empty: "Copy something and it shows up here".
- **Search**
  - Input: 40 high, `--fill-1`, radius 12, magnifier icon, placeholder "Search apps, files, settings". This is the only control that takes focus, and only when clicked.
  - Results: grouped as Apps / Files / Settings, rows 40 high, with ↑↓ Enter navigation.
  - Empty query: show recent items. No results: "No matches for "…"".
- **Performance**
  - 2x2 large cards (wide, 2 rows tall each): CPU, Memory, GPU, Disk. Each shows a 120s area chart with `--accent` stroke and a 12% fill.
  - Below them: a "Top processes" table with name, CPU % and memory, 5 rows, refreshed every 2s.

---

## 2. Widgets (desktop layer, per monitor, survives Win+D)

- **Grid:** cell 68, gap 12, origin 24px inset from the work area.
- **Sizes** (cells → px):
  - tile 1x1 (68)
  - S 2x2 (148)
  - M 4x2 (308x148)
  - L 4x4 (308x308)
  - Bar 12x2 (1028x148), music only
- **Shell:** radius `--r-widget` (tile: 16), padding 14. Theme class on the widget root: `.theme-liquid` (Liquid Glass) or `.theme-oled` (OLED Black). §8 is authoritative; `.theme-glass` / `.theme-black` remain as aliases.
  - **Glass:**
    - `--glass-fill` translucent tint plus `--glass-stroke` 1px inner border and a top highlight.
    - Real desktop blur isn't available inside one transparent webview. Option A: draw the user's wallpaper image, blurred 30px, as a fixed background behind each widget, aligned to screen coordinates. Option B: use the tint only. Use A when the wallpaper path can be read and B otherwise.
  - **Solid black:** `--black-fill` #0A0A0C, border `--black-stroke`.
  - **Accent:** one user colour applied to progress fills, the today marker, the clock second hand, active toggles and the check mark. Presets: Saffron (default), Coral, Mint, Sky, Iris, Rose, plus a custom colour.
- **Edit mode:** right-click a widget or the desktop and choose "Edit widgets", or use the gallery button.
  - Widgets show a dashed outline, a resize handle at the bottom-right corner (snaps to the size steps above) and an × badge.
  - Dragging lifts the widget with `scale(1.03)` and `--shadow-lift`. A ghost rectangle in `--accent-weak` with an `--accent` outline shows the target cells, and the drop snaps over 260ms using `--ease-spring`.
  - Widgets can't overlap. A blocked target turns the ghost `--danger`.
- **Gallery:** a 720x520 sheet in the settings style.
  - Left: categories (All, Time, Media, System, Productivity, Sky, Launch).
  - Right: live previews at 0.6 scale. Click adds the widget at the first free cell; dragging the preview onto the desktop also works.
  - A selected preview has a 2px `--accent` ring and a 22px check badge at top-right.

**Widget catalogue** (default size, then the empty/unavailable state):

| Widget | Sizes | Content | Empty / unavailable |
|---|---|---|---|
| Music card | S (art-led, vertical), M (art + controls + seek), Bar | art, title, artist, prev/play/next, seek, times. Bar adds shuffle, repeat, volume slider | "Nothing playing" (art becomes a neutral gradient tile) |
| Music art | S/L | full-bleed art, title over a bottom gradient, thin seek line | as above |
| Calendar | M | month title, week header (weekend in `--weekend`), today in an `--accent` circle | — (local) |
| Volume mixer | M/L | device dropdown + BT shortcut; rows "All", then each app session: 2-letter badge or app icon, name, bar-slider (row is the slider, 34 high, fill `--accent` gradient), %, "Mute" when muted | "No apps playing audio"; Core Audio unavailable state |
| Analog clock | S/L | dial with 4 ticks, hour/minute hands `--text-1`, second hand `--accent` | — |
| Digital clock | M/L | `--fs-hero` HH:MM with small seconds, date line | — |
| World clock | M | local big time + city; 2–3 rows: dot (sun = day `--sun`, moon = night `--text-3`), city, offset, time | "Add a city" |
| Habits / streak | M (portrait 2x3 allowed) | "Today" with ‹ ›, flame + "4 days in a row", 7-day dots, "All done today" button, habit rows with check, name, "12 days in total" | "Add your first habit" |
| Timer | S (circular) | label, MM:SS, accent progress, +5 / play-pause / reset, "Ends 19:06" | idle: "00:00", +1/+5 buttons |
| System rings | M | 3 rings CPU / RAM / Disk, 64px, 6px stroke, % inside | ring shows `—` |
| Weather | S/M | city, condition glyph, big temp, condition, summary line | "Set your city" |
| Sticky note | S/M | folder-tab top in `--note` yellow, editable text (focus on click only) | placeholder "Write something…" |
| Schedule / todo | M/L | sections Past (overdue tag `--danger`), Today (now-line), Tomorrow, No date, Done; + to add | "Nothing scheduled" |
| Date | S | month, big day number, weekday | — |
| Sky | S | gradient that follows sun position (night, dawn, day, dusk) with a sun/moon dot | uses clock; needs coordinates for real sunrise; without them, use 6:00/18:00 |
| Moon phase | S | rendered moon disc (CSS/SVG terminator) and phase name on hover | — (computed) |
| Quick-launch tiles | 1x1 each | glyph tile, radius 16, launches path | broken target: tile dims, shows "!" badge |

---

## 3. Icon grid (desktop layer, app-drawn)

- Tiles are 76x76, radius `--r-tile`, `--tile-bg` (#2A2F36 on black, glass in glass theme), with a 44px glyph. The grid pitch is 92 (16 gap). Labels are off by default, and a setting enables 12px labels below with a 2-line ellipsis.
- Glyphs: our own flat duotone icons. Kinds: folder (`--folder` yellow), document (`--doc` blue), image, video, music, archive, app (the real exe icon when available), link, recycle bin (red bin).
- States:
  - Hover: lift 2px and `--shadow-1`. A tooltip with the name appears after 500ms.
  - Selected: 2px `--accent` ring. Ctrl/Shift multi-select and rubber-band selection are supported.
  - Drag: tile scales 1.06 with `--shadow-lift`. The other tiles in the row slide apart over 200ms to open the target slot. On drop the tile snaps over 260ms with `--ease-spring`. Dropping onto a folder tile highlights the folder with `--accent-weak` and adds the item to it.
- **Folder tile (group):** 3x3 mini glyphs at 14px inside the tile. Click opens a popover:
  - Glass panel, radius 20, grid of up to 4x4 tiles.
  - Editable title at the top.
  - Drag items out to ungroup them.
- **Tidy all:** from the desktop context menu, or a toolbar button in edit mode. All tiles animate (staggered 15ms each) into rows from the top-left. Order: groups → folders → apps → files, then by name.
- Double-click / Enter: launch via ShellExecute.
- Brim never moves or deletes Explorer's files. "Remove tile" only removes the tile, and the context menu says so: "Remove from Brim (file stays)".
- Empty: on first run, a single glass hint card: "Add tiles: drag files here or pick from Settings > Desktop icons".

---

## 4. Taskbar settings (Settings > Taskbar)

- Title "Taskbar" + help icon. Subtitle: "Hide or restyle the taskbar on each monitor."
- **Monitor map:**
  - Rectangles drawn to scale from the real layout. This machine has the 2560x1440 primary and the portrait monitor on its left.
  - Each rectangle is `--fill-2`, radius 6, and labelled with its number. The selected one is `--accent` filled with dark text.
  - "Apply to all monitors" button at the top-right.
- Header: "Monitor 1 · 2560 x 1440 · Primary".
- **Brim dock**: 4 option cards, 180x84, each with a mini preview plus a label:
  - **Off**
  - **Floating dock**: pinned apps plus a separate tray island
  - **One dock**: everything in one centred bar
  - **Three islands**: start/search, apps, tray
  - The selected card gets a 2px `--accent` ring.
- **Dock themes:**
  - A grid of 240x72 preview cards with names: Brim, Windows-like, Frost, Paper, Neon. The last cell is "+N, Show all".
  - Under the grid, "Open theme folder" link.
- **Windows taskbar:**
  - Row: "Show the Windows taskbar" with a toggle and a help tooltip ("Brim restores it when it quits, crashes or Explorer restarts").
  - Row: "Style on the desktop" with a segmented control: Default / Transparent / Translucent / Blur. Disabled when the taskbar is hidden.
  - If hiding fails: inline `--warn` banner "Couldn't hide the taskbar on this monitor".
- Changes apply live. A footer note reads "Brim always puts your taskbar back when it closes."

---

## 5. Settings window + tray

- Window: 980x680 (min 760x520), Windows 11 Mica-style background (`--settings-bg`), custom title bar 40 high.
- Left nav (232 wide, items 36 high, radius 6):
  - General
  - Notch
  - Now cards
  - Widgets
  - Desktop icons
  - Taskbar
  - Appearance
  - Weather
  - About
  - The active item has `--fill-2` and a 3x16 `--accent` indicator bar.
- Content: max width 720, section title `--fs-lg`. Settings rows are 64 high, `--card-bg`, radius 8, and stack with 2px gaps. Each row has a label + description on the left and its control on the right.
- Controls:
  - toggle 40x20 (on = `--accent`)
  - segmented control, 32 high
  - dropdown, 32 high
  - accent swatches, 24px circles with a ring on the selected one
- Pages:
  - **Appearance**: theme Glass / Solid black (two preview cards), accent swatches, notch "Hide when idle", reduce motion.
  - **Notch**: show on which monitors, open on hover, hover delay, clock 12/24h, activities on/off each.
  - **Weather**: city search; Celsius/Fahrenheit. Privacy note: "Only your city or coordinates are sent to Open-Meteo."
- Tray icon: an original Brim mark, a rounded rectangle with a notch bite on top.
  - Menu: Open settings · Edit widgets · Tidy desktop icons · Pause Brim · Quit.
  - Left-click opens Settings.

---

## 6. Brand

- Mark: a 24px rounded square with a semicircular notch cut from the top edge, filled with `--accent`.
- Wordmark: "brim", lowercase, Segoe UI Variable Display 600, letter-spacing -0.02em.
- Wallpapers (mock and onboarding only): CSS gradients named Dusk Ridge, Polar Night and Harbour Fog. All original.

---

## 7. First-run setup wizard

- Opens on first launch, when no `settings.json` exists. Re-open it from Settings > General > "Run setup again". Re-running pre-fills the current choices and replaces nothing until "Finish".
- Window: 880x600 centred on the primary monitor. Settings style: `--settings-bg`, radius 12.
- Header: step dots, plus "Skip setup". Skip applies the recommended defaults.
- Footer: "Back" as a text button, "Next" as an accent button.
- Steps:
  1. **Welcome**: Brim mark, one line, "Start".
  2. **Look**: two large theme cards (360x220), **OLED Black** and **Liquid Glass**, each previewed live over the user's actual wallpaper. Under them: accent swatches. Note: "You can switch any time from the tray."
  3. **Screens**: the monitor map (same component as §4).
     - Per monitor, two toggles: "Notch" and "Widgets".
     - Default: notch on all monitors, widgets on the primary only.
     - At least one monitor must keep the notch or widgets on, otherwise "Next" is disabled with the hint "Turn on something for at least one screen".
  4. **Widgets**: the gallery grid in pick mode.
     - **Recommended set, preselected** (check badge + accent ring): Digital clock M, Calendar M, Weather S, Music card M, System rings M, Sticky note S, Quick-launch ×4.
     - Clicking a widget toggles it. Counter "8 selected". "Reset to recommended" link.
     - Each selected widget has a small monitor chip ("1", "2", "1+2"). Clicking the chip cycles through the monitors that have widgets enabled.
  5. **Notch cards**: the Now cards as toggleable chips, with defaults Media, Sound (output picker), Devices, Weather, CPU, System.
  6. **Weather**: city search (optional, "Skip" allowed). Includes the privacy note.
  7. **Done**: summary, "Finish".
     - Finish lays the chosen widgets out with auto-placement: they fill the left column from the top-left, top to bottom, wrapping to the right.
     - After that, a 4s pill activity: "Brim is ready".
- Nothing is applied to the real desktop until "Finish". Every step previews in-window only.

## 8. Themes (switch any time)

- The theme is **global with an optional per-monitor override**, because each monitor can have a different wallpaper.
- Switch from the tray menu > Theme, Settings > Appearance, or the wizard. The switch is a 200ms cross-fade with no relayout.
- Theme applies to widgets, desktop tiles, the add-items tray and dock islands. The notch stays solid black in every theme.

| | **OLED Black** (`.theme-oled`) | **Liquid Glass** (`.theme-liquid`) |
|---|---|---|
| Fill | `#000000` exactly (true black, OLED pixels off) | wallpaper blurred 40px + `rgba(255,255,255,.08)` tint, saturate 1.6 |
| Border | 1px `rgba(255,255,255,.07)` | 1px gradient stroke: `rgba(255,255,255,.55)` at top-left fading to `.08` at bottom-right |
| Highlight | none | specular rim: `inset 0 1px 0 rgba(255,255,255,.45)`, `inset 0 -1px 0 rgba(255,255,255,.08)`, plus a soft diagonal sheen (radial white 14% at 20%/0%) |
| Refraction | — | 2px inner "lens" edge: the blurred wallpaper is scaled 1.04 inside the shape so its edges look bent; skip it when reduced motion or low-power is on |
| Shadow | none (black on black) | `0 10px 30px rgba(0,0,0,.22)` |
| Inner panels | `#0D0D0F` | `rgba(255,255,255,.10)` |
| Text | `--text-1` | `--text-1` + `text-shadow 0 1px 2px rgba(0,0,0,.25)` for legibility over bright wallpapers |

- **Liquid Glass implementation:**
  - CSS blur can't reach the desktop through a transparent webview. The backend reads the current wallpaper with `SystemParametersInfo(SPI_GETDESKWALLPAPER)` per monitor and gives its file to the layer.
  - The layer draws the wallpaper as a full-monitor `background` behind every widget (`background-attachment` fixed to monitor coordinates, `filter: blur(40px)` on a pseudo-element, clipped by the widget's border radius).
  - Re-read the wallpaper when `WM_SETTINGCHANGE` fires.
  - If the wallpaper can't be read (slideshow, Spotlight, solid colour): fall back to tint-only `rgba(30,30,40,.45)`, and Appearance shows a note: "Wallpaper unreadable, using a frosted tint."
- **Other themes kept:** "Slate", which is the notch card colour `#1B222B`.

## 9. Per-monitor placement

- Settings > **Screens** (new nav item after General). It uses the monitor map from §4.
- Selecting a monitor shows:
  - **Notch on this screen** toggle
  - **Widgets on this screen** toggle
  - **Desktop icons on this screen** toggle
  - **Theme**: "Use global (OLED Black)" or override, as a dropdown
- Every widget has a **Screen** setting, opened by right-clicking the widget and choosing "Show on…":
  - Choices: "Monitor 1", "Monitor 2", "All screens"
  - "All screens" mirrors the widget. Each copy has its own position but shared state: the same note text, the same timer.
- If a monitor is disconnected: its widgets are kept in config, hidden, and restored when it returns.
- Never move them onto another screen automatically. Instead, show the note "2 widgets are on a disconnected screen" with "Move here".
- The notch on a portrait monitor uses the same 760-wide panel; it fits in the 1440 width.

## 10. Sliders (all: master volume, mixer rows, media seek, settings)

- **Press-and-drag is mandatory.**
  - On `pointerdown` anywhere on the hit area, call `setPointerCapture(pointerId)` and track `pointermove` until `pointerup` or `pointercancel`, even when the pointer leaves the slider or the window.
  - Clicking the track jumps to that point **and** keeps dragging from there.
  - Clicking the **thumb** does not jump: it drags relative to where you grabbed it.
- **Hit area:** 28px tall, even when the visual track is 4px. The thumb is 14px, 18px while dragging. Mixer rows are 34px: the whole row is the hit area.
- **Easy 0 and 100%:**
  - Value = clamp((x - left) / width, 0, 1). Movement past either end pins the value at 0 or 100.
  - Snap to 0/100 within 2% of the ends.
  - Add 6px of dead zone beyond each end of the track that still counts as 0 or 100.
- **Keyboard and wheel** (when the slider is hovered or focused):
  - Arrows ±1
  - Shift+arrows ±10
  - PgUp/PgDn ±10
  - Home/End go to 0/100
  - Wheel ±2
- **While dragging:**
  - The value label updates every frame.
  - Backend writes are throttled to ~30 Hz, and a final write goes out on release.
  - Ignore backend polling updates for this control until 300ms after release, so the thumb never fights the pointer.
- **Seek bar:** preview the time while dragging, and seek only on release.
- `cursor: grab`, then `grabbing` while dragging. `touch-action: none`.
- Accessibility: `role="slider"` with `aria-valuenow`, `aria-valuemin` and `aria-valuemax`.
