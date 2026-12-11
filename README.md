<p align="center">
  <img src="res/svgdesigner.svg" alt="SVG Designer Studio" width="110" />
</p>

<h1 align="center">SVG Designer Studio</h1>

<p align="center">
  Native desktop SVG editor — edit, preview, optimize, and export to React / React Native / PNG / Data URI<br/>
  <sub>Built on the <strong>nex</strong> framework · Go + React/Vite · works fully offline</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.2--R111226-orange?style=flat-square" alt="version"/>
  <img src="https://img.shields.io/badge/nex-0.1.3--R111226-blue?style=flat-square" alt="nex"/>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="platform"/>
  <img src="https://img.shields.io/badge/react-19-61DAFB?style=flat-square&logo=react&logoColor=white" alt="react"/>
  <img src="https://img.shields.io/badge/go-1.27-00ADD8?style=flat-square&logo=go" alt="go"/>
  <img src="https://img.shields.io/badge/license-source--available-critical?style=flat-square" alt="license"/>
</p>

---

## What is SVG Designer Studio?

SVG Designer Studio is a native desktop application built on the **nex framework** (Go backend + React/Vite frontend, native OS webview).

Open or paste any SVG, tweak it in the editor, and watch the preview update in real time. Keep your files in a personal **SVG library**, turn PNG / JPG / WebP images into vector SVG, and ask an optional **AI assistant** (Claude Code or Codex, installed on your computer) to edit or refine them. When ready, export the result as optimized SVG, a ready-to-use React or React Native component, a high-resolution PNG, or a Data URI — all processing runs locally.

<p align="center">
  <img src="res/sds-ui.png" alt="SVG Designer Studio — UI screenshot" width="900"/>
</p>

---

## Features

| Feature | Details |
|---|---|
| Live editor | Syntax textarea with synchronized line gutter, Tab indent, auto-indent on Enter (one level deeper after an opening tag), live SVG/XML syntax validation with bottom warning and line/column jump, undo/redo, drag-and-drop file loading, file import via native dialog, SVG merge (drop onto a non-empty document) with automatic id-collision-safe, coordinate-system-preserving merge and a minimal X/Y/Scale confirmation popup, snippets menu (rect/circle/ellipse/line/path/text plus wrap-selection-in-`<g>` or an empty `<g transform>` skeleton) |
| Find and replace | Cmd/Ctrl+F (or the **Find** pill), Cmd/Ctrl+H to add replace; match case, whole word, regular expressions (`$1`, `$&` in the replacement), match counter, Enter / Shift+Enter or Cmd/Ctrl+G to step, **Replace** and **All** (undoable) |
| Right-click menu | Undo, Redo, Cut, Copy, Paste, Delete, Select all, Find…, Find and replace…, and **Wrap in `<g>`** for the selection or the element under the cursor |
| SVG library | Folder `libreria` inside the app's own folder, shown as a **tree** (up to 3 folder levels, e.g. `icons/brand/Logo`) with search; open, save, save as, rename / move (also by **drag and drop** onto a folder), duplicate, delete, create / rename / move folders (empty folders are kept; delete only when empty), open the folder in the file manager. An example file is created on first launch and an `index.json` listing every file is kept up to date. Switching or replacing a file with pending edits asks to save, discard or cancel |
| Library import / export | **Import** a folder that contains an `index.json` (or just `.svg` files); files already present are skipped. **Export** writes the whole library plus its `index.json` to a folder you choose |
| Image → SVG | **Import** (or drop onto the editor) a PNG, JPG, WebP, GIF or BMP to open the converter: side-by-side original / SVG preview, live re-trace while you adjust **Colors** (up to 64), **Detail**, **Smoothness**, **Noise filter**, **Gradients**, **Background** (keep or remove) and **Resolution**, with palette, path, gradient count and size. The result is always **pure vector**: one path per color, filled with a flat color or a linear gradient where the region shades, semi-transparent areas (shadows, glows) kept with their opacity — never an embedded bitmap. **Open in editor** loads the result; **Refine with AI** saves it to the library and asks the AI assistant to rebuild it from the original image (cleaner shapes, real colors, text), then reloads the file when it is done |
| AI assistant panel (resizable: drag its left edge) | The **sparkle** button opens a chat column with **Claude Code** and **Codex** pills (a dot shows whether each CLI was found). It talks directly to the installed command-line tool — no API keys or accounts are handled by the app. Working directory (the SVG library by default), model selector, **Allow Edits** / **Read only**, messages while it works (Enter redirects, Alt+Enter queues), screenshots (paste, drop or attach, up to 4), remembered chats with history, rename and delete. When the assistant edits the open file it is reloaded from disk (unsaved edits are never overwritten) |
| Live SVG preview | SVG rendered in real time on a transparent checker background, zoom (25%–1000%) with pan, auto fit-to-view on load and on demand |
| Click-to-select | Click any shape in the Preview to select its full element (syncs the editor's selection to its entire source range, open tag through matching close tag); the root `<svg>` itself is never selectable |
| Optimize | Pure-JS SVGO-like optimizer; shows before/after in KB (e.g. `4.2 KB → 2.8 KB −33%`) |
| Prettify | Indent-formatted SVG via DOMParser/XMLSerializer, preserves all comments (including outside the root `<svg>`) |
| React export | Full JSX component `SvgComponent = (props) => (...)` with camelCase attributes and `{...props}` spread |
| React Native export | `react-native-svg` component with auto-generated imports and PascalCase elements |
| PNG export | Canvas render at 3×–8× density into a 128/256/512/1024 logical base size (aspect-ratio-preserving, centered, transparent padding), independent on-screen zoom/pan/fit-to-view; saves as PNG via native save dialog |
| Data URI | Base64 and URL-encoded SVG data URIs |
| Copy / Download | Every output tab has native clipboard copy and file download via OS save dialog with pre-filled filename and correct file type binding |
| Theme | System / Light / Dark via `nex appearance.info()` — follows native OS appearance |
| App icon | The splash and the About window compose the icon with a short animation; it follows the light / dark scheme and respects reduced-motion |
| Single instance | One window enforced via `dev.vlt.svg-designer` lock |

### Where the app keeps its data

Everything lives in the app's own folder (macOS: `~/Library/Application Support/SVG Designer Studio/`, Windows: `%AppData%\SVG Designer Studio\`, Linux: `~/.config/SVG Designer Studio/`) — `prefs.json`, the `libreria/` SVG library, `ai-chats.json` (chat history) and a `tmp/` folder for images in flight.

File ids: up to 3 `/`-separated segments; each starts with a letter, then letters, digits, `-` or `_` (max 64).

---

## Requirements

| Tool | Version |
|---|---|
| Go | 1.27.5+ |
| Node | 20.19+ or 22.12+ |
| C compiler | Required by cgo/webview |

Platform extras: macOS needs Xcode Command Line Tools, Linux needs GTK/WebKitGTK development packages (`libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, `libglib2.0-dev`, `pkg-config`) plus a C/C++ toolchain, and Windows builds are produced through the configured mingw-w64 cross target in CI.

---

## Development

```bash
make dev
```

Starts Vite HMR on `127.0.0.1:5179` and the Go backend on `127.0.0.1:34115`.

---

## Build

```bash
make build
```

Output: `release/0.1.2-R111226/<platform>/SVG Designer Studio.app|exe`

**CI**: `.github/workflows/build.yml` runs this same build on every push, one native GitHub-hosted runner per target OS/arch (darwin amd64+arm64, linux amd64, linux arm64, windows amd64 cross-built via mingw-w64) — cgo/WebKit bindings mean it can't cross-compile from a single host. Pushing a tag in the required `v<AppVersion>-<AppBuild>` format, for example `v0.1.2-R111226`, also publishes a GitHub Release with a zip per platform plus the Linux `.deb` packages.

**macOS bundle signing**: both `make dev` and `make build` ad-hoc sign (`codesign --force --deep --sign -`) the `.app` bundle they produce — a bare `go build` binary copied into `Contents/MacOS` has no bundle-level signature, which makes Launch Services refuse to open it at all (`_LSOpenURLsWithCompletionHandler() failed with error -54`). This free ad-hoc signature is enough for local/CI-built, non-quarantined bundles; it does **not** satisfy Gatekeeper for a bundle downloaded from the internet — that still needs a real Developer ID signature + notarization (out of scope).

---

## Project structure

```text
svg-designer/
├── .github/workflows/build.yml  # CI: cross-platform build matrix on every push, GitHub Release on version tags
├── main.go                # entry point — 1440×900, single instance "dev.vlt.svg-designer", compiled-in update URL, framework preferences + AI, library handlers
├── app_security.go        # SecurityPolicy — allows all operations (no native confirmation dialogs)
├── prefs.go               # validator for the app's UI-settings preference, plugged into the framework preferences (Config.Preferences)
├── version.go             # fallback app metadata (0.1.2 / R111226)
├── app/library/           # SVG library on the "libreria" folder tree + index.json, import / export + tests
├── .env                   # app identity (NEX_APP_NAME, NEX_APP_ID, …) + NEX_UPDATE_URL (development override of the updates source)
├── build.go, dev.go, go.mod, Makefile, config/, internal/, nex/   # nex framework 0.1.3 runtime (updater, preferences, integrity seal, embedded webview) — not modified
├── frontend/
│   └── src/
│       ├── main.jsx               # React entry point
│       ├── App.jsx                # boot gate + shell: toolbar, library, split editor/preview, AI panel, dialogs, converter, history
│       ├── index.css              # CSS variables, dark/light theme, syntax-highlight colors
│       ├── components/
│       │   ├── BootSplash.jsx     # startup splash (animated app icon + sequential title reveal)
│       │   ├── SvgDesignerIcon.jsx # animated app icon (splash, About)
│       │   ├── Editor.jsx         # file tab, gutter, highlight + find marks, find/replace, right-click menu, snippets, drop to open/merge/convert
│       │   ├── Preview.jsx        # live SVG preview — zoom/pan/fit-to-view (props) + element highlight box
│       │   ├── OutputPanel.jsx    # 5-tab output — manages zoom/pan/fit-to-view/scale state
│       │   ├── Toolbar.jsx        # library toggle, New / Import / Save / Save as, optimize, prettify, color picker, tabs, AI, theme
│       │   ├── LibraryPanel.jsx   # library tree with search, rename / move / duplicate / delete, folders, import / export library
│       │   ├── AiPanel.jsx        # AI chat column (provider pills, working directory, model, permissions, queue, history)
│       │   ├── TraceDialog.jsx    # image → SVG converter with live preview and "Refine with AI"
│       │   ├── Dialogs.jsx        # name + confirm dialogs
│       │   ├── ColorPicker.jsx    # color picker: gradient sq + hue strip + hex input (no deps)
│       │   ├── UpdaterPanel.jsx   # automatic updates group (status, check, download, install, settings)
│       │   ├── NexLogo.jsx        # animated nex framework logo (framework file)
│       │   └── VltLogo.jsx        # animated vlT logo (framework file)
│       ├── views/
│       │   ├── About.jsx          # app info, license, framework and nex license views
│       │   └── Settings.jsx       # two columns of grouped rows: appearance, workspace, toolbar, tabs, library, data, preferences file, updates, app info
│       ├── styles/                # one .css file per component/view (NexLogo.css / VltLogo.css hold the framework logo styles)
│       └── lib/
│           ├── nex.js             # nex JS bridge (framework file — not modified)
│           ├── theme.js           # OS theme detection via nex appearance.info() + theme preference persistence
│           ├── uiSettings.js      # UI_KEY + DEFAULT_UI (shared App.jsx ⇄ Settings.jsx)
│           ├── library.js         # RPC wrapper for the library handlers
│           ├── ai.js              # providers + AI settings on top of the framework nex.ai bridge
│           ├── images.js          # screenshot preparation for the AI panel
│           ├── trace/             # trace.js (image → SVG: palette, despeckle, contour tracing, simplification, Bézier fitting), trace.worker.js, index.js (decode, rasterize, worker bridge)
│           ├── highlight.js       # pure-JS tokenizers: highlightSvg() + highlightJsx()
│           ├── colorAtCursor.js   # color detection at cursor + HSV↔hex utilities
│           └── svg/
│               ├── defaults.js       # empty default (editor starts blank)
│               ├── tagScanner.js     # scanElements()/findTagEnd() — shared stack-based SVG tag scanner
│               ├── elementLocator.js # resolveElementRange() + findElementAtSelection() — bidirectional full-element selection
│               ├── merge.js          # extractSvgInner()/applyMerge() — id-collision-safe drag&drop merge
│               ├── parseSvg.js       # parseSvgLenient() — shared 3-tier lenient SVG parse (used by prettify + optimize)
│               ├── validate.js       # strict SVG/XML syntax validation for the live editor warning
│               ├── scheme.js         # resolveColorScheme()/injectScheme() — @media (prefers-color-scheme) preprocessing for Preview + PNG
│               ├── optimize.js       # pure-JS SVGO-like optimizer
│               ├── prettify.js       # DOMParser indent serializer, preserves all comments
│               ├── attrs.js          # normalizeSvgAttr() — path/points/style value cleanup
│               ├── toReact.js        # SVG → React JSX component
│               ├── toReactNative.js  # SVG → react-native-svg component
│               ├── toPng.js          # Canvas → PNG Blob (base size + scale, aspect-preserving)
│               └── dataUri.js        # base64 / URL-encoded data URIs
└── res/                   # brand assets (svgdesigner.svg auto-adapts to OS light/dark) + sds-ui.png (README screenshot) + framework fonts (CenturyGothic, Montserrat Light + OFL license)
```

---

## License

Source-Available — Copyright © 2026 vlT di Veronesi Lorenzo.  
See [LICENSE](LICENSE) for terms.
