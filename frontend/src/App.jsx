import { useCallback, useEffect, useRef, useState } from "react";
import { FiX } from "react-icons/fi";
import { AiPanel } from "./components/AiPanel.jsx";
import { BootSplash } from "./components/BootSplash.jsx";
import { ConfirmDialog, NameDialog } from "./components/Dialogs.jsx";
import { Editor } from "./components/Editor.jsx";
import { LibraryPanel } from "./components/LibraryPanel.jsx";
import { OutputPanel } from "./components/OutputPanel.jsx";
import { Toolbar } from "./components/Toolbar.jsx";
import { TraceDialog } from "./components/TraceDialog.jsx";
import About from "./views/About.jsx";
import Settings from "./views/Settings.jsx";
import { ai, AI_KEY, AI_MIN_WIDTH, loadAiSettings } from "./lib/ai.js";
import { library, suggestName, uniqueCopyName } from "./lib/library.js";
import { prepareImage } from "./lib/images.js";
import * as nex from "./lib/nex.js";
import { DEFAULT_SVG, DEFAULT_TITLE_TAG } from "./lib/svg/defaults.js";
import { optimize } from "./lib/svg/optimize.js";
import { getColorAtCursor } from "./lib/colorAtCursor.js";
import { resolveElementRange, findElementAtSelection } from "./lib/svg/elementLocator.js";
import { base64ToBlob, imageMime, IMAGE_PATTERNS } from "./lib/trace/index.js";
import { applyTheme, getBrowserSystemTheme, getNexSystemTheme, getThemePreference, syncThemeWithNexAppearance } from "./lib/theme.js";
import { prefs } from "./lib/nex.js";
import { UI_KEY, DEFAULT_UI } from "./lib/uiSettings.js";
import "./styles/App.css";

const HISTORY_LIMIT = 100;
const LIBRARY_WIDTH = 268;

function ensureTitle(svg) {
  if (!svg || /<title[\s>]/i.test(svg)) return svg;
  const m = svg.match(/<svg\b[^>]*>/i);
  if (!m) return svg;
  const insertAt = m.index + m[0].length;
  return svg.slice(0, insertAt) + `\n  ${DEFAULT_TITLE_TAG}` + svg.slice(insertAt);
}

function extractPath(raw) {
  if (!raw || raw.canceled) return null;
  if (typeof raw === "string") return raw || null;
  if (Array.isArray(raw)) return raw[0] || null;
  if (Array.isArray(raw.paths)) return raw.paths[0] || null;
  return raw.path || raw.filename || null;
}

function fileNameOf(path) {
  return String(path ?? "").split(/[\\/]/).pop() ?? "";
}

export default function App() {
  const [bootTheme,     setBootTheme]     = useState(() => getBrowserSystemTheme());
  const [booting,       setBooting]       = useState(true);
  const [svgCode,       setSvgCodeState]  = useState(DEFAULT_SVG);
  const [current,       setCurrent]       = useState({ name: null, svg: DEFAULT_SVG });
  const [suggested,     setSuggested]     = useState(null);
  const [items,         setItems]         = useState([]);
  const [folders,       setFolders]       = useState([]);
  const [expandReq,     setExpandReq]     = useState({ token: 0, paths: [] });
  const [itemsLoading,  setItemsLoading]  = useState(true);
  const [activeTab,     setActiveTab]     = useState("preview");
  const [optimizeStats, setOptimizeStats] = useState(null);
  const [aboutOpen,     setAboutOpen]     = useState(false);
  const [settingsOpen,  setSettingsOpen]  = useState(false);
  const [divActive,     setDivActive]     = useState(false);
  const [editorSel,     setEditorSel]     = useState(null);
  const [fitToken,      setFitToken]      = useState(0);
  const [focusRequest,  setFocusRequest]  = useState(null);
  const [clearSelectionToken, setClearSelectionToken] = useState(0);
  const [nameDialog,    setNameDialog]    = useState(null);
  const [confirm,       setConfirm]       = useState(null);
  const [notice,        setNotice]        = useState(null);
  const [traceSource,   setTraceSource]   = useState(null);
  const [aiSettings,    setAiSettingsState] = useState(loadAiSettings);
  const [aiOpen,        setAiOpen]        = useState(false);
  const [aiDetected,    setAiDetected]    = useState(null);
  const [aiDetecting,   setAiDetecting]   = useState(false);
  const [libraryPath,   setLibraryPath]   = useState("");
  const [aiWidth,       setAiWidth]       = useState(() => loadAiSettings().width);
  const [aiDivActive,   setAiDivActive]   = useState(false);
  const [hlTarget,      setHlTarget]      = useState(null);
  const [aiRequest,     setAiRequest]     = useState(null);

  const [uiSettings, setUiSettingsState] = useState(() => {
    try {
      const raw = localStorage.getItem(UI_KEY);
      if (!raw) return DEFAULT_UI;
      return { ...DEFAULT_UI, ...JSON.parse(raw) };
    } catch { return DEFAULT_UI; }
  });

  const [splitPct, setSplitPct] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(UI_KEY) ?? "{}").splitPct;
      return saved >= 18 && saved <= 82 ? saved : DEFAULT_UI.splitPct;
    } catch { return DEFAULT_UI.splitPct; }
  });
  const splitRefValue = useRef(splitPct);

  const debounceRef    = useRef(null);
  const bodyRef        = useRef(null);
  const splitRef       = useRef(null);
  const isDragging     = useRef(false);
  const aiDragging     = useRef(false);
  const aiWidthRef     = useRef(aiWidth);
  const pickerRangeRef = useRef(null);
  const svgCodeRef     = useRef(DEFAULT_SVG);
  const currentRef     = useRef(current);
  const historyRef     = useRef({ past: [], future: [] });
  const noticeRef      = useRef(null);

  const dirty = svgCode !== current.svg;
  const libraryOpen = uiSettings.showLibrary;

  useEffect(() => {
    applyTheme(getThemePreference());
    getNexSystemTheme().then(setBootTheme).catch(() => {});
    syncThemeWithNexAppearance(getThemePreference()).catch(() => {});
  }, []);

  useEffect(() => { svgCodeRef.current = svgCode; }, [svgCode]);
  useEffect(() => { currentRef.current = current; }, [current]);

  const flash = useCallback((type, message) => {
    clearTimeout(noticeRef.current);
    setNotice({ type, message });
    noticeRef.current = setTimeout(() => setNotice(null), 3200);
  }, []);

  function pushHistory(prev) {
    const history = historyRef.current;
    history.past.push(prev);
    if (history.past.length > HISTORY_LIMIT) history.past.shift();
    history.future = [];
  }

  function setSvgCode(nextOrUpdater, options = {}) {
    const { history = true } = options;
    const prev = svgCodeRef.current;
    const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (next === prev) return;
    if (history) pushHistory(prev);
    svgCodeRef.current = next;
    setSvgCodeState(next);
  }

  function undoSvgCode() {
    const history = historyRef.current;
    if (!history.past.length) return false;
    const previous = history.past.pop();
    history.future.push(svgCodeRef.current);
    svgCodeRef.current = previous;
    setSvgCodeState(previous);
    return true;
  }

  function redoSvgCode() {
    const history = historyRef.current;
    if (!history.future.length) return false;
    const next = history.future.pop();
    history.past.push(svgCodeRef.current);
    if (history.past.length > HISTORY_LIMIT) history.past.shift();
    svgCodeRef.current = next;
    setSvgCodeState(next);
    return true;
  }

  function loadDoc(svg, name, suggestion = null) {
    historyRef.current = { past: [], future: [] };
    svgCodeRef.current = svg;
    setSvgCodeState(svg);
    setCurrent({ name, svg: name ? svg : DEFAULT_SVG });
    setSuggested(suggestion);
    setEditorSel(null);
    setFitToken((t) => t + 1);
  }

  const detectAi = useCallback(async () => {
    setAiDetecting(true);
    try {
      setAiDetected(await ai.detect());
    } catch {
      setAiDetected([]);
    } finally {
      setAiDetecting(false);
    }
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const [list, dirs] = await Promise.all([library.list(), library.folders().catch(() => [])]);
      setItems(list);
      setFolders(Array.isArray(dirs) ? dirs : []);
      return list;
    } catch {
      setItems([]);
      setFolders([]);
      return null;
    } finally {
      setItemsLoading(false);
    }
  }, []);

  useEffect(() => {
    detectAi();
    refreshList();
    library.location().then((r) => setLibraryPath(r.path)).catch(() => {});
  }, [detectAi, refreshList]);

  function setAiSettings(patch) {
    setAiSettingsState((prev) => {
      const next = { ...prev, ...patch };
      const serialized = JSON.stringify(next);
      try { localStorage.setItem(AI_KEY, serialized); } catch {}
      prefs.set(AI_KEY, serialized).catch(() => {});
      return next;
    });
  }

  function setUiSettings(patch) {
    setUiSettingsState((prev) => {
      const next = { ...prev, ...patch };
      const serialized = JSON.stringify(next);
      try { localStorage.setItem(UI_KEY, serialized); } catch {}
      prefs.set(UI_KEY, serialized).catch(() => {});
      return next;
    });
  }

  async function handleAiFinished(edits) {
    await refreshList();
    const name = currentRef.current.name;
    if (!edits || !name) return;
    try {
      const doc = await library.read(name);
      const saved = currentRef.current;
      if (doc.svg === saved.svg) return;
      if (svgCodeRef.current !== saved.svg) {
        flash("err", "The assistant changed the file on disk; your unsaved edits were kept");
        return;
      }
      setSvgCode(doc.svg);
      setCurrent({ name: doc.name, svg: doc.svg });
      flash("ok", `Reloaded ${name} — changed by the assistant`);
    } catch {}
  }

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (!svgCode?.trim()) { setOptimizeStats(null); return; }
      try { setOptimizeStats(optimize(svgCode)); } catch { setOptimizeStats(null); }
    }, 350);
    return () => clearTimeout(debounceRef.current);
  }, [svgCode]);

  useEffect(() => {
    if (!uiSettings.visibleTabs.includes(activeTab)) {
      setActiveTab(uiSettings.visibleTabs[0] ?? "preview");
    }
  }, [uiSettings.visibleTabs]);

  async function persist(name) {
    const svg = svgCodeRef.current;
    try {
      await library.write(name, svg);
      setCurrent({ name, svg });
      setSuggested(null);
      await refreshList();
      flash("ok", `Saved ${name}`);
      return true;
    } catch {
      flash("err", "Save failed");
      return false;
    }
  }

  function requestName(mode, then) {
    setNameDialog({
      title: mode === "saveAs" ? "Save as new SVG" : "Save SVG",
      initial: currentRef.current.name ?? suggestName(suggested),
      confirmLabel: "Save",
      existing: items.map((i) => i.name),
      onSubmit: async (name) => {
        setNameDialog(null);
        if (await persist(name)) then?.();
      },
    });
  }

  function handleSave(then) {
    const name = currentRef.current.name;
    if (name) {
      persist(name).then((ok) => { if (ok) then?.(); });
    } else {
      requestName("save", then);
    }
  }

  function guard(action) {
    const isDirty = svgCodeRef.current !== currentRef.current.svg;
    if (!isDirty) { action(); return; }
    const name = currentRef.current.name;
    setConfirm({
      title: "Unsaved changes",
      message: name
        ? `“${name}” has changes that are not saved to the library.`
        : "The current SVG has changes that are not saved to the library.",
      actions: [
        { label: "Cancel", kind: "ghost", onClick: () => setConfirm(null) },
        { label: "Discard", kind: "danger", onClick: () => { setConfirm(null); action(); } },
        { label: "Save", kind: "primary", onClick: () => { setConfirm(null); handleSave(action); } },
      ],
    });
  }

  function openFile(name) {
    if (name === currentRef.current.name) return;
    guard(async () => {
      try {
        const doc = await library.read(name);
        loadDoc(doc.svg, doc.name);
      } catch {
        flash("err", `Unable to open ${name}`);
        refreshList();
      }
    });
  }

  function newFile() {
    guard(() => loadDoc(DEFAULT_SVG, null));
  }

  function handleSvgLoad(content, sourceName) {
    guard(() => loadDoc(ensureTitle(content), null, sourceName ?? null));
  }

  function openTrace(blob, name) {
    setTraceSource({ blob, name });
  }

  function handleTraceApply(svg, title) {
    setTraceSource(null);
    guard(() => {
      loadDoc(svg, null, title);
      flash("ok", "Image converted — save it to keep it in the library");
    });
  }

  async function startRefine(name, src, size) {
    let images = [];
    try {
      const type = src.blob.type || imageMime(src.name) || "image/png";
      images = [await prepareImage(new File([src.blob], src.name || "source.png", { type }))];
    } catch {}
    const sep = libraryPath.includes("\\") ? "\\" : "/";
    const path = libraryPath ? `${libraryPath}${sep}${name.split("/").join(sep)}.svg` : `${name}.svg`;
    const prompt = [
      `The SVG file ${path} was traced automatically from the attached image (${src.name || "source image"}, ${size.width}×${size.height}).`,
      "Rewrite that file so it reproduces the image as faithfully as possible while staying clean and easy to edit:",
      "- keep the same viewBox, width and height, and keep a <title>;",
      "- use simple shapes (rect, circle, ellipse, line, polygon) wherever the image has them, and merge or simplify noisy paths;",
      "- use the image's real colors, and gradients only where the image has them;",
      "- recreate legible text as <text> with a sensible font-family;",
      "- drop specks and stray artifacts left by the tracer.",
      "The result must stay pure vector: never embed raster images (no <image>, no data: URIs, no base64), and never reference external files.",
      "Overwrite the file in place, then reply with a short summary of what you changed.",
    ].join("\n");
    if (aiSettings.cwd) setAiSettings({ cwd: "" });
    setAiOpen(true);
    setAiRequest({ token: Date.now(), prompt, images });
    flash("ok", `Saved ${name} — the AI assistant is refining it`);
  }

  function handleTraceRefine(svg, title, size) {
    const src = traceSource;
    setTraceSource(null);
    guard(() => {
      loadDoc(svg, null, title);
      const existing = items.map((i) => i.name);
      let initial = suggestName(title);
      if (existing.some((n) => n.toLowerCase() === initial.toLowerCase())) initial = uniqueCopyName(initial, existing);
      setNameDialog({
        title: "Save the traced SVG, then refine it with AI",
        initial,
        confirmLabel: "Save and refine",
        existing,
        onSubmit: async (name) => {
          setNameDialog(null);
          if (await persist(name)) startRefine(name, src, size);
        },
      });
    });
  }

  function importFile() {
    guard(async () => {
      try {
        const result = await nex.dialog.open({
          title: "Import SVG or image",
          filters: [
            { name: "SVG or image", patterns: ["*.svg", ...IMAGE_PATTERNS] },
            { name: "SVG files", patterns: ["*.svg"] },
            { name: "Images to convert", patterns: IMAGE_PATTERNS },
            { name: "All files", patterns: ["*"] },
          ],
        });
        const path = extractPath(result);
        if (!path) return;
        const name = fileNameOf(path);
        const mime = imageMime(name);
        if (mime) {
          const { data } = await nex.fs.read(path, "base64");
          openTrace(base64ToBlob(data, mime), name);
          return;
        }
        const { data: content } = await nex.fs.read(path, "utf8");
        if (!content) return;
        loadDoc(ensureTitle(content), null, name);
        nex.recentDocs.add(path).catch(() => {});
      } catch {
        flash("err", "Import failed");
      }
    });
  }

  function expandFolders(paths) {
    setExpandReq((r) => ({ token: r.token + 1, paths }));
  }

  function parentsOf(path) {
    const parts = path.split("/");
    return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  }

  async function moveFile(name, next) {
    if (next === name) return;
    if (items.some((i) => i.name.toLowerCase() === next.toLowerCase() && i.name !== name)) {
      flash("err", "A file with that name already exists");
      return;
    }
    try {
      await library.rename(name, next);
      if (currentRef.current.name === name) setCurrent((c) => ({ ...c, name: next }));
      expandFolders(parentsOf(next).slice(0, -1));
      await refreshList();
    } catch {
      flash("err", "Rename failed");
    }
  }

  function renameFile(name) {
    setNameDialog({
      title: `Rename ${name}`,
      initial: name,
      confirmLabel: "Rename",
      existing: items.map((i) => i.name),
      onSubmit: (next) => {
        setNameDialog(null);
        moveFile(name, next);
      },
    });
  }

  function duplicateFile(name) {
    const existing = items.map((i) => i.name);
    setNameDialog({
      title: `Duplicate ${name}`,
      initial: uniqueCopyName(name, existing),
      confirmLabel: "Duplicate",
      existing,
      onSubmit: async (next) => {
        setNameDialog(null);
        try {
          await library.duplicate(name, next);
          expandFolders(parentsOf(next).slice(0, -1));
          await refreshList();
          flash("ok", `Duplicated as ${next}`);
        } catch {
          flash("err", "Duplicate failed");
        }
      },
    });
  }

  function newFolder(parent) {
    setNameDialog({
      kind: "folder",
      title: parent ? `New folder in ${parent}` : "New folder",
      initial: parent ? `${parent}/` : "",
      confirmLabel: "Create",
      existing: folders,
      onSubmit: async (next) => {
        setNameDialog(null);
        try {
          await library.folderCreate(next);
          expandFolders(parentsOf(next));
          await refreshList();
        } catch {
          flash("err", "Unable to create the folder");
        }
      },
    });
  }

  function renameFolder(path) {
    setNameDialog({
      kind: "folder",
      title: `Rename folder ${path}`,
      initial: path,
      confirmLabel: "Rename",
      existing: folders,
      onSubmit: async (next) => {
        setNameDialog(null);
        if (next === path) return;
        try {
          await library.folderRename(path, next);
          const cur = currentRef.current.name;
          if (cur && cur.startsWith(`${path}/`)) setCurrent((c) => ({ ...c, name: `${next}/${cur.slice(path.length + 1)}` }));
          expandFolders(parentsOf(next));
          await refreshList();
        } catch {
          flash("err", "Unable to rename the folder (name taken or too many levels)");
        }
      },
    });
  }

  async function deleteFolder(path) {
    try {
      await library.folderDelete(path);
      await refreshList();
    } catch {
      flash("err", "Unable to delete the folder (it must be empty)");
    }
  }

  async function deleteFile(name) {
    try {
      await library.remove(name);
      if (currentRef.current.name === name) setCurrent({ name: null, svg: DEFAULT_SVG });
      await refreshList();
    } catch {
      flash("err", "Delete failed");
    }
  }

  async function pickFolder(title) {
    try {
      return extractPath(await nex.dialog.open({ title, directory: true }));
    } catch {
      return null;
    }
  }

  async function importLibrary() {
    const path = await pickFolder("Import a library folder");
    if (!path) return;
    try {
      const r = await library.importFolder(path);
      await refreshList();
      if (r.imported === 0 && r.skipped === 0) flash("err", "No SVG files found in that folder");
      else flash("ok", `Imported ${r.imported} file${r.imported === 1 ? "" : "s"}${r.skipped ? `, ${r.skipped} already present` : ""}${r.failed ? `, ${r.failed} failed` : ""}`);
    } catch {
      flash("err", "Library import failed");
    }
  }

  async function exportLibrary() {
    const path = await pickFolder("Choose where to export the library");
    if (!path) return;
    try {
      const r = await library.exportFolder(path);
      flash("ok", `Exported ${r.exported} file${r.exported === 1 ? "" : "s"} with index.json to libreria/`);
    } catch {
      flash("err", "Library export failed");
    }
  }

  async function revealLibrary() {
    try {
      const { path } = await library.location();
      await nex.shell.openPath(path);
    } catch {
      flash("err", "Library folder unavailable");
    }
  }

  function handleClear() {
    setSvgCode("");
    setOptimizeStats(null);
  }

  useEffect(() => {
    function onKeyDown(e) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        if (e.shiftKey) requestName("saveAs");
        else handleSave();
        return;
      }
      const target = e.target;
      const tag = target?.tagName?.toLowerCase?.();
      const editable = target?.isContentEditable || tag === "textarea" || tag === "input" || tag === "select";
      if (editable) return;
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;
      const handled = isUndo ? undoSvgCode() : redoSvgCode();
      if (handled) e.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function handleDividerDown(e) {
    isDragging.current = true;
    setDivActive(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleDividerMove(e) {
    if (!isDragging.current) return;
    const rect = splitRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    const next = Math.max(18, Math.min(82, pct));
    splitRefValue.current = next;
    setSplitPct(next);
  }

  function handleDividerUp() {
    if (isDragging.current) setUiSettings({ splitPct: Math.round(splitRefValue.current * 10) / 10 });
    isDragging.current = false;
    setDivActive(false);
  }

  function handleAiDividerDown(e) {
    aiDragging.current = true;
    setAiDivActive(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleAiDividerMove(e) {
    if (!aiDragging.current) return;
    const rect = bodyRef.current?.getBoundingClientRect();
    if (!rect) return;
    const max = Math.max(AI_MIN_WIDTH, Math.min(900, rect.width - (libraryOpen ? LIBRARY_WIDTH : 0) - 520));
    const next = Math.round(Math.max(AI_MIN_WIDTH, Math.min(max, rect.right - e.clientX)));
    aiWidthRef.current = next;
    setAiWidth(next);
  }

  function handleAiDividerUp() {
    if (!aiDragging.current) return;
    aiDragging.current = false;
    setAiDivActive(false);
    setAiSettings({ width: aiWidthRef.current });
  }

  useEffect(() => {
    setHlTarget(findElementAtSelection(svgCode, editorSel?.start, editorSel?.end));
  }, [svgCode, editorSel]);

  const colorAtCursor = getColorAtCursor(svgCode, editorSel?.start);

  function handleSelectElement(tagName, count) {
    const range = resolveElementRange(svgCode, tagName, count);
    if (!range) return;
    setEditorSel({ start: range.start, end: range.end });
    setFocusRequest({ start: range.start, end: range.end, token: Date.now() });
  }

  function handleClearSelection() {
    setEditorSel(null);
    setClearSelectionToken((t) => t + 1);
  }

  function handlePickerOpen() {
    const ca = getColorAtCursor(svgCode, editorSel?.start);
    pickerRangeRef.current = ca ? { start: ca.start, end: ca.end } : null;
  }

  function handlePickerClose() {
    pickerRangeRef.current = null;
  }

  function handleColorChange(hex) {
    const range = pickerRangeRef.current;
    if (!range) return;
    setSvgCode((prev) => prev.slice(0, range.start) + hex + prev.slice(range.end));
    pickerRangeRef.current = { start: range.start, end: range.start + hex.length };
  }

  const bootDone = useCallback(() => setBooting(false), []);

  if (booting) {
    return <BootSplash title="SVG Designer Studio" theme={bootTheme} onDone={bootDone} />;
  }

  return (
    <div className="app">
      <Toolbar
        fileName={current.name}
        dirty={dirty}
        libraryOpen={libraryOpen}
        libraryWidth={libraryOpen ? LIBRARY_WIDTH : 0}
        aiWidth={aiOpen ? aiWidth + 5 : 0}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((o) => !o)}
        splitPct={splitPct}
        svgCode={svgCode}
        optimizeStats={optimizeStats}
        colorAtCursor={colorAtCursor}
        showOptimize={uiSettings.showOptimize}
        showPrettify={uiSettings.showPrettify}
        showColorPicker={uiSettings.showColorPicker}
        activeTab={activeTab}
        visibleTabs={uiSettings.visibleTabs}
        onToggleLibrary={() => setUiSettings({ showLibrary: !libraryOpen })}
        onNew={newFile}
        onImport={importFile}
        onSave={() => handleSave()}
        onSaveAs={() => requestName("saveAs")}
        onSvgChange={setSvgCode}
        onTabChange={setActiveTab}
        onAboutOpen={() => { setSettingsOpen(false); setAboutOpen(true); }}
        onSettingsOpen={() => { setAboutOpen(false); setSettingsOpen(true); }}
        onPickerOpen={handlePickerOpen}
        onPickerClose={handlePickerClose}
        onColorChange={handleColorChange}
      />

      <div className="app-body" ref={bodyRef}>
        {libraryOpen && (
          <LibraryPanel
            items={items}
            folders={folders}
            expandReq={expandReq}
            currentName={current.name}
            dirty={dirty}
            loading={itemsLoading}
            onOpen={openFile}
            onNew={newFile}
            onRename={renameFile}
            onDuplicate={duplicateFile}
            onMove={moveFile}
            onNewFolder={newFolder}
            onRenameFolder={renameFolder}
            onDeleteFolder={deleteFolder}
            onDelete={deleteFile}
            onReveal={revealLibrary}
            onImportLibrary={importLibrary}
            onExportLibrary={exportLibrary}
          />
        )}

        <div className="app-split" ref={splitRef}>
          <div className="app-pane" style={{ width: `${splitPct}%` }}>
            <Editor
              value={svgCode}
              fileName={current.name}
              onChange={setSvgCode}
              onLoad={handleSvgLoad}
              onTraceImage={(file) => openTrace(file, file.name)}
              onSelectionChange={setEditorSel}
              focusRequest={focusRequest}
              clearSelectionToken={clearSelectionToken}
              hlTarget={hlTarget}
              onUndo={undoSvgCode}
              onRedo={redoSvgCode}
              onClear={handleClear}
            />
          </div>

          <div
            className={`app-divider${divActive ? " app-divider--active" : ""}`}
            onPointerDown={handleDividerDown}
            onPointerMove={handleDividerMove}
            onPointerUp={handleDividerUp}
            onPointerCancel={handleDividerUp}
            aria-hidden="true"
          />

          <div className="app-pane app-pane--output">
            <OutputPanel
              svgCode={svgCode}
              activeTab={activeTab}
              hlTarget={hlTarget}
              fitToken={fitToken}
              onFitToView={() => setFitToken((t) => t + 1)}
              onSelectElement={handleSelectElement}
              onClearSelection={handleClearSelection}
            />
          </div>
        </div>

        {aiOpen && (
          <div
            className={`app-divider${aiDivActive ? " app-divider--active" : ""}`}
            onPointerDown={handleAiDividerDown}
            onPointerMove={handleAiDividerMove}
            onPointerUp={handleAiDividerUp}
            onPointerCancel={handleAiDividerUp}
            aria-hidden="true"
          />
        )}
        <AiPanel
          open={aiOpen}
          width={aiWidth}
          settings={aiSettings}
          onSettings={setAiSettings}
          detected={aiDetected}
          detecting={aiDetecting}
          onDetect={detectAi}
          libraryPath={libraryPath}
          fileName={current.name}
          request={aiRequest}
          onRunFinished={handleAiFinished}
        />
      </div>

      {notice && <div className={`app-notice app-notice--${notice.type}`} role="status">{notice.message}</div>}

      {traceSource && (
        <TraceDialog
          source={traceSource}
          aiAvailable={Boolean(aiDetected?.some((d) => d.available))}
          onCancel={() => setTraceSource(null)}
          onApply={handleTraceApply}
          onRefine={handleTraceRefine}
        />
      )}
      {nameDialog && <NameDialog {...nameDialog} onCancel={() => setNameDialog(null)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(null)} />}

      {aboutOpen && (
        <div className="about-overlay">
          <div className="glass-panel" role="region" aria-label="About">
            <button className="glass-panel__close" type="button" onClick={() => setAboutOpen(false)} aria-label="Close">
              <FiX size={15} />
            </button>
            <About />
          </div>
        </div>
      )}

      {settingsOpen && (
        <div className="about-overlay">
          <div className="glass-panel" role="region" aria-label="Settings">
            <button className="glass-panel__close" type="button" onClick={() => setSettingsOpen(false)} aria-label="Close">
              <FiX size={15} />
            </button>
            <Settings
              onOpenAbout={() => { setSettingsOpen(false); setAboutOpen(true); }}
              uiSettings={uiSettings}
              onUiSettings={setUiSettings}
            />
          </div>
        </div>
      )}
    </div>
  );
}
