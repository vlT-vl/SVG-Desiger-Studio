# Changelog

## 0.1.2 — R111226

- New workspace layout shared with REACT Motion Studio: library on the left, editor and preview in the middle, AI assistant on the right
- SVG library: keep your files in the app's own `libreria` folder, shown as a folder tree with search; open, save, save as, rename or move (also by drag and drop), duplicate, delete, create and rename folders, open the folder in the file manager
- Library import and export: bring in a folder of SVG files (with or without `index.json`) and export the whole library with its index
- Unsaved-changes guard: switching or replacing a file with pending edits asks to save, discard or cancel; Cmd/Ctrl+S saves, Shift adds Save as
- Image to SVG: import or drop a PNG, JPG, WebP, GIF or BMP to open a converter with side-by-side preview and live controls for colors, detail, smoothness, noise, gradients, background and resolution; the result is always pure vector, with gradients for shaded areas and transparency kept for shadows and glows
- Refine with AI: a converted image can be saved to the library and handed to the AI assistant together with the original image, to be rebuilt with clean shapes, real colors and text
- AI assistant panel: chat with the Claude Code or Codex CLI installed on your computer, working in the SVG library by default, with model selection, read-only or edit mode, messages while it works, screenshots, and remembered chats with history
- Editor: find and replace with match case, whole word and regular expressions; auto-indent after an opening tag; a right-click menu with undo, redo, cut, copy, paste, delete, select all, find, replace and wrap in `<g>`
- Settings and About with the same glass pages as REACT Motion Studio: two columns of grouped settings (appearance, workspace, toolbar, output tabs, library folder, data, preferences file, updates, app info) and an About page with license and framework views
- New animated app icon in the splash screen and in About; new animated nex and vlT logos
- Runs on the nex framework 0.1.3: release builds carry an integrity seal and check themselves at launch, and Linux builds also ship a `.deb` package

## 0.1.1 — R291026

- Automatic updates: the app checks for new releases at launch and can download and install them from Settings
- Theme and interface settings are saved by the app and survive restarts
- Redesigned Settings: appearance, interface toggles, preferences file location, updates, data backup and app info
- The window opens at a size that fits laptop screens
- Scrollbars are hidden everywhere while scrolling keeps working
- Runs on the nex framework 0.1.2

## 0.1.0 — R130726

First release of SVG Designer Studio.

- Live SVG editor with line numbers, syntax highlighting, live syntax warnings and undo/redo
- Real-time preview with zoom, pan and fit-to-view; click a shape to select its source
- Optimize and Prettify, with the size saving shown in the toolbar
- Color picker for the color under the cursor
- Snippets and wrap-in-group for new elements
- Drag and drop to open an SVG or merge it into the current one
- Export as React component, React Native component, high-resolution PNG and Data URI, with copy and save
- System, light and dark themes
