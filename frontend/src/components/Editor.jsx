import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FiAlertTriangle, FiArrowDown, FiArrowRight, FiArrowUp, FiCheck, FiChevronRight, FiCopy, FiGitMerge,
  FiImage, FiMaximize2, FiPlus, FiSearch, FiTrash2, FiUpload, FiX,
} from "react-icons/fi";
import { highlightSvg } from "../lib/highlight.js";
import { extractSvgInner, applyMerge } from "../lib/svg/merge.js";
import { resolveElementRange, findInsertionPoint, appendEdit } from "../lib/svg/elementLocator.js";
import { validateSvgSyntax } from "../lib/svg/validate.js";
import { DEFAULT_TITLE_TAG } from "../lib/svg/defaults.js";
import { isImageFile } from "../lib/trace/index.js";
import * as nex from "../lib/nex.js";
import "../styles/Editor.css";

const ELEMENT_SNIPPETS = [
  { label: "Rectangle", code: '<rect x="0" y="0" width="200" height="40" rx="13" ry="13" fill="#cccccc"/>' },
  { label: "Circle",    code: '<circle cx="60" cy="60" r="50" fill="#cccccc"/>' },
  { label: "Ellipse",   code: '<ellipse cx="100" cy="60" rx="80" ry="40" fill="#cccccc"/>' },
  { label: "Line",      code: '<line x1="20" y1="20" x2="220" y2="120" stroke="#cccccc" stroke-width="8" stroke-linecap="round"/>' },
  { label: "Path",      code: '<path d="M20 120 C80 20 150 180 220 80" fill="none" stroke="#cccccc" stroke-width="8" stroke-linecap="round"/>' },
  { label: "Text",      code: '<text class="wordmark" x="45" y="60" font-size="44" dominant-baseline="central" fill="#cccccc">text</text>' },
  { label: "Comment",   code: '<!-- comment -->' },
];

const GROUP_SKELETON = '<g transform="translate(0, 0) scale(1)">\n</g>';
const EDITOR_LINE_HEIGHT = 13 * 1.6;
const EDITOR_PAD_TOP = 10;
const TOP_OBSCURE_PX = 50;
const BOTTOM_OBSCURE_PX = 58;
const MAX_MATCHES = 5000;
const MAX_MARKS = 1500;
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
const MOD = IS_MAC ? "⌘" : "Ctrl+";
const SHIFT = IS_MAC ? "⇧" : "Shift+";

function trimBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

function formatSnippetBlock(str, depth = 1) {
  const pad = "  ".repeat(depth);
  return trimBlankLines(str.split("\n")).map((line) => pad + line).join("\n");
}

function normalizeWrapRange(code, range) {
  if (!range) return null;
  let contentStart = Math.max(0, Math.min(range.start, range.end));
  let contentEnd = Math.min(code.length, Math.max(range.start, range.end));
  while (contentStart < contentEnd && /\s/.test(code[contentStart])) contentStart++;
  while (contentEnd > contentStart && /\s/.test(code[contentEnd - 1])) contentEnd--;
  if (contentStart >= contentEnd) return null;
  const lineStart = code.lastIndexOf("\n", contentStart - 1) + 1;
  const prefix = code.slice(lineStart, contentStart);
  const baseIndent = prefix.match(/^[ \t]*/)?.[0] ?? "";
  const replaceStart = /^[ \t]*$/.test(prefix) ? lineStart : contentStart;
  return { contentStart, contentEnd, replaceStart, replaceEnd: contentEnd, baseIndent };
}

function formatWrappedInner(str, baseIndent) {
  const [firstLine, ...restLines] = trimBlankLines(str.split("\n"));
  return [
    baseIndent + "  " + firstLine,
    ...restLines.map((line) => (line.trim() ? "  " + line : "")),
  ].join("\n");
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildRegex(query, { matchCase, word, regex }, flags = "g") {
  if (!query) return null;
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (word) source = `\\b(?:${source})\\b`;
  try {
    return new RegExp(source, flags + (matchCase ? "" : "i") + "m");
  } catch {
    return null;
  }
}

function findMatches(text, re) {
  const out = [];
  if (!re) return out;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) && out.length < MAX_MATCHES) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    out.push({ start: m.index, end: m.index + m[0].length, groups: m });
  }
  return out;
}

function expandReplacement(template, m) {
  return template.replace(/\$(\$|&|\d{1,2})/g, (_, token) => {
    if (token === "$") return "$";
    if (token === "&") return m[0];
    return m[Number(token)] ?? "";
  });
}

function opensBlock(lineBefore) {
  const tag = lineBefore.match(/<([A-Za-z][\w:.-]*)(?:\s[^<>]*)?>\s*$/);
  if (!tag) return false;
  return !/\/>\s*$/.test(lineBefore);
}

function clipboardText(result) {
  if (typeof result === "string") return result;
  return result?.text ?? "";
}

export function Editor({
  value, fileName, onChange, onLoad, onTraceImage, onSelectionChange, focusRequest, clearSelectionToken, hlTarget, onUndo, onRedo, onClear,
}) {
  const textareaRef    = useRef(null);
  const gutterRef      = useRef(null);
  const hlRef          = useRef(null);
  const marksRef       = useRef(null);
  const findInputRef   = useRef(null);
  const seekRef        = useRef(null);
  const pendingCaret   = useRef(null);
  const snippetsBtnRef  = useRef(null);
  const snippetsMenuRef = useRef(null);
  const contextMenuRef  = useRef(null);
  const contextStateRef = useRef(null);

  const [dropping,     setDropping]     = useState(false);
  const [dropZone,     setDropZone]     = useState(null);
  const [dropKind,     setDropKind]     = useState("svg");
  const [copied,       setCopied]       = useState(false);
  const [pendingDrop,  setPendingDrop]  = useState(null);
  const [importError,  setImportError]  = useState(null);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [contextMenu,  setContextMenu]  = useState(null);
  const [editorObscured, setEditorObscured] = useState({ top: false, bottom: false });
  const [txStr,    setTxStr]    = useState("0");
  const [tyStr,    setTyStr]    = useState("0");
  const [scaleStr, setScaleStr] = useState("1");

  const [findOpen,    setFindOpen]    = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [query,       setQuery]       = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase,   setMatchCase]   = useState(false);
  const [word,        setWord]        = useState(false);
  const [regex,       setRegex]       = useState(false);
  const [index,       setIndex]       = useState(0);
  const [scrollReq,   setScrollReq]   = useState(0);

  const safe = value ?? "";
  const lineCount = (safe.match(/\n/g) || []).length + 1;
  const svgIssue = useMemo(() => validateSvgSyntax(safe), [safe]);
  const base = (fileName || "Untitled").split("/").pop();

  const tx = Number(txStr);
  const ty = Number(tyStr);
  const scale = Number(scaleStr);
  const mergeValid = Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(scale);

  const searching = findOpen && query !== "";
  const re = useMemo(() => (searching ? buildRegex(query, { matchCase, word, regex }) : null), [searching, query, matchCase, word, regex]);
  const badRegex = searching && !re;
  const matches = useMemo(() => findMatches(safe, re), [safe, re]);
  const cur = matches.length ? Math.min(index, matches.length - 1) : -1;

  const marksHtml = useMemo(() => {
    if (!matches.length) return "";
    let html = "";
    let last = 0;
    const shown = matches.length > MAX_MARKS ? matches.slice(Math.max(0, cur - MAX_MARKS / 2), Math.max(0, cur - MAX_MARKS / 2) + MAX_MARKS) : matches;
    shown.forEach((m) => {
      html += escapeHtml(safe.slice(last, m.start));
      const isCur = matches[cur] === m;
      html += `<mark class="editor-mark${isCur ? " editor-mark--current" : ""}">${escapeHtml(safe.slice(m.start, m.end))}</mark>`;
      last = m.end;
    });
    return html + escapeHtml(safe.slice(last)) + "\n";
  }, [matches, cur, safe]);

  function keepEditorSelection(e) {
    e.preventDefault();
  }

  useEffect(() => {
    if (pendingCaret.current == null) return;
    const ta = textareaRef.current;
    if (ta) {
      const { start, end } = pendingCaret.current;
      ta.focus();
      ta.selectionStart = start;
      ta.selectionEnd = end;
      onSelectionChange?.({ start, end });
    }
    pendingCaret.current = null;
  });

  useEffect(() => {
    if (!searching) return;
    const from = seekRef.current ?? textareaRef.current?.selectionStart ?? 0;
    seekRef.current = null;
    const next = matches.findIndex((m) => m.start >= from);
    setIndex(next >= 0 ? next : 0);
    setScrollReq((n) => n + 1);
  }, [query, matchCase, word, regex, findOpen]);

  useEffect(() => {
    if (seekRef.current == null) return;
    const from = seekRef.current;
    seekRef.current = null;
    const next = matches.findIndex((m) => m.start >= from);
    setIndex(next >= 0 ? next : 0);
    setScrollReq((n) => n + 1);
  }, [matches]);

  useEffect(() => {
    if (!findOpen) return;
    const el = marksRef.current?.querySelector(".editor-mark--current");
    const ta = textareaRef.current;
    if (!el || !ta) return;
    const top = el.offsetTop;
    if (top < ta.scrollTop + 40 || top > ta.scrollTop + ta.clientHeight - 60) {
      ta.scrollTop = Math.max(0, top - ta.clientHeight / 2);
    }
    const left = el.offsetLeft;
    if (left < ta.scrollLeft || left > ta.scrollLeft + ta.clientWidth - 40) ta.scrollLeft = Math.max(0, left - 60);
    syncScroll();
  }, [scrollReq]);

  useEffect(() => {
    if (!focusRequest) return;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(focusRequest.start, focusRequest.end);
    const line = (safe.slice(0, focusRequest.start).match(/\n/g) || []).length;
    ta.scrollTop = Math.max(0, line * EDITOR_LINE_HEIGHT - ta.clientHeight / 2 + EDITOR_LINE_HEIGHT);
    requestAnimationFrame(() => updateEditorObscured(focusRequest.start));
  }, [focusRequest]);

  useEffect(() => {
    if (!clearSelectionToken) return;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.selectionStart = ta.selectionEnd = ta.selectionStart;
  }, [clearSelectionToken]);

  useEffect(() => {
    if (!snippetsOpen) return;
    function onDown(e) {
      if (!snippetsMenuRef.current?.contains(e.target) && !snippetsBtnRef.current?.contains(e.target)) {
        setSnippetsOpen(false);
      }
    }
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [snippetsOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    function onDown(e) {
      if (!contextMenuRef.current?.contains(e.target)) closeContextMenu();
    }
    function onKey(e) {
      if (e.key === "Escape") closeContextMenu();
    }
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", closeContextMenu);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", closeContextMenu);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const menu = contextMenuRef.current;
    if (!menu) return;
    function onNativeDown(e) {
      if (!e.target?.closest?.("[data-ctx-action]")) return;
      handleContextAction(e);
    }
    menu.addEventListener("pointerdown", onNativeDown, true);
    menu.addEventListener("mousedown", onNativeDown, true);
    return () => {
      menu.removeEventListener("pointerdown", onNativeDown, true);
      menu.removeEventListener("mousedown", onNativeDown, true);
    };
  }, [contextMenu]);

  useLayoutEffect(() => {
    if (!contextMenu || contextMenu.measured) return;
    const menu = contextMenuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const x = Math.max(6, Math.min(contextMenu.x, window.innerWidth - rect.width - 6));
    const y = Math.max(6, Math.min(contextMenu.y, window.innerHeight - rect.height - 6));
    setContextMenu((m) => (m ? { ...m, x, y, measured: true } : m));
  }, [contextMenu]);

  function closeContextMenu() {
    contextStateRef.current = null;
    setContextMenu(null);
  }

  function commit(next, start, end = start) {
    pendingCaret.current = { start, end };
    onChange(next);
  }

  function openFind(withReplace) {
    const ta = textareaRef.current;
    if (ta && ta.selectionStart !== ta.selectionEnd) {
      const picked = safe.slice(ta.selectionStart, ta.selectionEnd);
      if (picked.length <= 200 && !picked.includes("\n")) setQuery(picked);
    }
    setFindOpen(true);
    if (withReplace) setReplaceOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }

  function closeFind() {
    setFindOpen(false);
    const ta = textareaRef.current;
    const m = matches[cur];
    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      if (m) {
        ta.selectionStart = m.start;
        ta.selectionEnd = m.end;
        onSelectionChange?.({ start: m.start, end: m.end });
      }
    });
  }

  function step(dir) {
    if (!matches.length) return;
    setIndex((cur + dir + matches.length) % matches.length);
    setScrollReq((n) => n + 1);
  }

  function replaceOne() {
    const m = matches[cur];
    if (!m) return;
    const text = regex ? expandReplacement(replacement, m.groups) : replacement;
    seekRef.current = m.start + text.length;
    onChange(safe.slice(0, m.start) + text + safe.slice(m.end));
  }

  function replaceAll() {
    if (!matches.length) return;
    let out = "";
    let last = 0;
    for (const m of matches) {
      out += safe.slice(last, m.start) + (regex ? expandReplacement(replacement, m.groups) : replacement);
      last = m.end;
    }
    seekRef.current = 0;
    onChange(out + safe.slice(last));
  }

  function onFindKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeFind();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.target === findInputRef.current || !replaceOpen) step(e.shiftKey ? -1 : 1);
      else replaceOne();
    }
  }

  function onRootKeyDown(e) {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === "f" && !e.shiftKey) {
      e.preventDefault();
      openFind(e.altKey);
    } else if (mod && key === "h") {
      e.preventDefault();
      openFind(true);
    } else if (mod && key === "g" && findOpen) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  }

  function wrapRangeAt(ta) {
    if (ta.selectionStart !== ta.selectionEnd) return { start: ta.selectionStart, end: ta.selectionEnd };
    return hlTarget ? resolveElementRange(safe, hlTarget.tagName, hlTarget.count) : null;
  }

  function handleContextMenu(e) {
    const ta = e.currentTarget;
    e.preventDefault();
    const sel = { start: ta.selectionStart, end: ta.selectionEnd };
    const wrap = wrapRangeAt(ta);
    contextStateRef.current = { sel, wrap };
    setSnippetsOpen(false);
    setContextMenu({ x: e.clientX, y: e.clientY, sel, wrap, measured: false });
  }

  async function runContextAction(action, state) {
    const ta = textareaRef.current;
    const { sel, wrap } = state;
    const selected = safe.slice(sel.start, sel.end);
    switch (action) {
      case "undo":
        onUndo?.();
        break;
      case "redo":
        onRedo?.();
        break;
      case "cut":
        if (!selected) break;
        try { await nex.clipboard.native.writeText(selected); } catch { break; }
        commit(safe.slice(0, sel.start) + safe.slice(sel.end), sel.start);
        break;
      case "copy":
        if (!selected) break;
        try { await nex.clipboard.native.writeText(selected); } catch {}
        ta?.focus();
        break;
      case "paste": {
        let text = "";
        try { text = clipboardText(await nex.clipboard.native.readText()); } catch {}
        if (!text) {
          ta?.focus();
          break;
        }
        commit(safe.slice(0, sel.start) + text + safe.slice(sel.end), sel.start + text.length);
        break;
      }
      case "delete":
        if (!selected) break;
        commit(safe.slice(0, sel.start) + safe.slice(sel.end), sel.start);
        break;
      case "selectAll":
        pendingCaret.current = { start: 0, end: safe.length };
        ta?.focus();
        if (ta) {
          ta.selectionStart = 0;
          ta.selectionEnd = safe.length;
          onSelectionChange?.({ start: 0, end: safe.length });
        }
        pendingCaret.current = null;
        break;
      case "find":
        openFind(false);
        break;
      case "replace":
        openFind(true);
        break;
      case "wrap":
        insertWrapInG(wrap);
        break;
      default:
        break;
    }
  }

  function handleContextAction(e) {
    const item = e.target?.closest?.("[data-ctx-action]");
    if (!item) return;
    e.preventDefault();
    e.stopPropagation();
    const state = contextStateRef.current ?? contextMenu;
    if (!state || item.dataset.disabled === "true") return;
    const action = item.dataset.ctxAction;
    closeContextMenu();
    runContextAction(action, state);
  }

  function insertSnippet(text) {
    if (!safe.trim()) {
      const prefix = `<svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps" viewBox="0 0 512 512" width="512" height="512">\n  ${DEFAULT_TITLE_TAG}\n`;
      const inner  = formatSnippetBlock(text, 1);
      commit(prefix + inner + "\n</svg>", prefix.length + inner.length);
      setSnippetsOpen(false);
      return;
    }
    const ta = textareaRef.current;
    const pos = ta ? ta.selectionStart : safe.length;
    const insertion = findInsertionPoint(safe, pos);
    if (!insertion) return;
    const block = formatSnippetBlock(text, insertion.depth);
    const edit = appendEdit(safe, insertion, block);
    commit(safe.slice(0, edit.start) + edit.text + safe.slice(edit.end), edit.start + edit.text.length);
    setSnippetsOpen(false);
  }

  function insertWrapInG(range) {
    const normalized = normalizeWrapRange(safe, range);
    if (!normalized) return;
    const { contentStart, contentEnd, replaceStart, replaceEnd, baseIndent } = normalized;
    const inner = formatWrappedInner(safe.slice(contentStart, contentEnd), baseIndent);
    const wrapped = `${baseIndent}<g transform="translate(0, 0) scale(1)">\n${inner}\n${baseIndent}</g>`;
    commit(safe.slice(0, replaceStart) + wrapped + safe.slice(replaceEnd), replaceStart + wrapped.length);
  }

  function syncScroll() {
    const ta = textareaRef.current;
    if (!ta) return;
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
    if (hlRef.current) {
      hlRef.current.scrollTop  = ta.scrollTop;
      hlRef.current.scrollLeft = ta.scrollLeft;
    }
    if (marksRef.current) {
      marksRef.current.scrollTop  = ta.scrollTop;
      marksRef.current.scrollLeft = ta.scrollLeft;
    }
    updateEditorObscured(ta.selectionStart);
  }

  function updateEditorObscured(pos) {
    const ta = textareaRef.current;
    if (!ta) return;
    const line = (safe.slice(0, pos).match(/\n/g) || []).length;
    const visualY = line * EDITOR_LINE_HEIGHT - ta.scrollTop + EDITOR_PAD_TOP;
    const next = {
      top: visualY < TOP_OBSCURE_PX,
      bottom: visualY > ta.clientHeight - BOTTOM_OBSCURE_PX,
    };
    setEditorObscured((prev) => (prev.top === next.top && prev.bottom === next.bottom ? prev : next));
  }

  function reportSelection(target) {
    const range = { start: target.selectionStart, end: target.selectionEnd };
    onSelectionChange?.(range);
    updateEditorObscured(range.start);
  }

  function handleKeyDown(e) {
    const key = e.key.toLowerCase();
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (key === "z" || key === "y")) {
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      const handled = isUndo ? onUndo?.() : isRedo ? onRedo?.() : false;
      if (handled) e.preventDefault();
      return;
    }
    if (e.key === "Escape") {
      if (pendingDrop) setPendingDrop(null);
      if (contextMenu) closeContextMenu();
      return;
    }
    const ta = textareaRef.current;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (e.key === "Tab") {
      e.preventDefault();
      commit(safe.slice(0, start) + "  " + safe.slice(end), start + 2);
      return;
    }
    if (e.key === "Enter" && !mod && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const lineStart = safe.lastIndexOf("\n", start - 1) + 1;
      const lineBefore = safe.slice(lineStart, start);
      const indent = lineBefore.match(/^[ \t]*/)[0];
      const after = safe.slice(end);
      const opens = opensBlock(lineBefore);
      if (opens && /^\s*<\//.test(after.split("\n")[0])) {
        const inner = indent + "  ";
        commit(safe.slice(0, start) + "\n" + inner + "\n" + indent + after.replace(/^[ \t]*/, ""), start + 1 + inner.length);
      } else {
        const insert = "\n" + indent + (opens ? "  " : "");
        commit(safe.slice(0, start) + insert + safe.slice(end), start + insert.length);
      }
    }
  }

  async function handleCopy() {
    if (!safe) return;
    try {
      await nex.clipboard.native.writeText(safe);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  function handleBlur() {
    if (contextMenu) return;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.selectionStart = ta.selectionEnd = ta.selectionStart;
  }

  function focusIssue() {
    if (!svgIssue) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const pos = Math.max(0, Math.min(safe.length, svgIssue.offset ?? 0));
    ta.focus();
    ta.selectionStart = ta.selectionEnd = pos;
    onSelectionChange?.({ start: pos, end: pos });
    const line = Math.max(1, svgIssue.line ?? 1);
    ta.scrollTop = Math.max(0, (line - 1) * EDITOR_LINE_HEIGHT - ta.clientHeight / 2 + EDITOR_LINE_HEIGHT);
    syncScroll();
  }

  function draggedImage(e) {
    const items = [...(e.dataTransfer?.items ?? [])];
    return items.some((i) => i.kind === "file" && /^image\/(png|jpeg|webp|gif|bmp)$/.test(i.type));
  }

  function handleDragOver(e) {
    if (!e.dataTransfer?.types?.includes?.("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropping(true);
    const image = draggedImage(e);
    setDropKind(image ? "image" : "svg");
    if (image || !safe.trim()) {
      setDropZone("replace");
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    setDropZone(e.clientY - rect.top < rect.height / 2 ? "replace" : "merge");
  }

  function handleDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDropping(false);
      setDropZone(null);
    }
  }

  async function handleDrop(e) {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    setDropping(false);
    const zone = dropZone ?? "merge";
    setDropZone(null);
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (isImageFile(file)) {
      onTraceImage?.(file);
      return;
    }
    try {
      const text = await file.text();
      const extracted = extractSvgInner(text);
      if (!extracted) {
        setImportError(file.name);
        return;
      }
      if (!safe.trim() || zone === "replace") {
        (onLoad ?? onChange)(text, file.name);
        return;
      }
      setPendingDrop({ ...extracted, name: file.name });
      setTxStr("0");
      setTyStr("0");
      setScaleStr("1");
    } catch {
      setImportError(file.name);
    }
  }

  function handleMergeApply() {
    if (!pendingDrop || !mergeValid) return;
    onChange(applyMerge(safe, pendingDrop, tx, ty, scale));
    setPendingDrop(null);
  }

  function handleMergeCardKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      setPendingDrop(null);
    } else if (e.key === "Enter" && mergeValid) {
      e.preventDefault();
      handleMergeApply();
    }
  }

  const menuSel = contextMenu?.sel;
  const hasSel = Boolean(menuSel && menuSel.start !== menuSel.end);
  const contextItems = contextMenu ? [
    { action: "undo", label: "Undo", hint: `${MOD}Z` },
    { action: "redo", label: "Redo", hint: `${SHIFT}${MOD}Z` },
    null,
    { action: "cut", label: "Cut", hint: `${MOD}X`, disabled: !hasSel },
    { action: "copy", label: "Copy", hint: `${MOD}C`, disabled: !hasSel },
    { action: "paste", label: "Paste", hint: `${MOD}V` },
    { action: "delete", label: "Delete", disabled: !hasSel },
    { action: "selectAll", label: "Select all", hint: `${MOD}A`, disabled: !safe },
    null,
    { action: "find", label: "Find…", hint: `${MOD}F` },
    { action: "replace", label: "Find and replace…", hint: `${MOD}H` },
    ...(contextMenu.wrap ? [null, { action: "wrap", label: "Wrap in <g>" }] : []),
  ] : [];

  return (
    <div className="editor-root" onKeyDown={onRootKeyDown}>
      <div className="editor-tabs" role="tablist" aria-label="Open file">
        <button role="tab" aria-selected="true" className="editor-tab editor-tab--active" type="button" title={fileName ? `${fileName}.svg` : "Not saved yet"}>
          <span className="editor-tab__label">{base}.svg</span>
          {svgIssue && <span className="editor-tab__dot" aria-hidden="true" />}
        </button>
      </div>

      <div
        className={`editor-wrap${dropping ? " editor-wrap--dropping" : ""}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="editor-gutter" ref={gutterRef} aria-hidden="true">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i + 1} className="editor-gutter__line">{i + 1}</div>
          ))}
        </div>

        <div className="editor-body">
          <div
            ref={hlRef}
            className="editor-hl"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: highlightSvg(safe) + "\n" }}
          />
          <div ref={marksRef} className="editor-marks" aria-hidden="true" dangerouslySetInnerHTML={{ __html: marksHtml }} />
          <textarea
            ref={textareaRef}
            className="editor-textarea"
            value={safe}
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
            onKeyDown={handleKeyDown}
            onSelect={(e) => reportSelection(e.target)}
            onKeyUp={(e) => reportSelection(e.target)}
            onClick={(e) => reportSelection(e.target)}
            onContextMenu={handleContextMenu}
            onBlur={handleBlur}
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            aria-label="SVG source code"
          />
        </div>

        {svgIssue && (
          <button className="editor-syntax-warning" type="button" onClick={focusIssue} title={svgIssue.message}>
            <FiAlertTriangle size={14} />
            <span className="editor-syntax-warning__label">SVG syntax warning</span>
            <span className="editor-syntax-warning__where">
              {svgIssue.line ?? "?"}{svgIssue.column ? `:${svgIssue.column}` : ""}
            </span>
            <span className="editor-syntax-warning__msg">{svgIssue.message}</span>
          </button>
        )}

        {findOpen && (
          <div className="editor-find" role="search" onKeyDown={onFindKeyDown}>
            <div className="editor-find__row">
              <button
                className={`editor-find__btn editor-find__chevron${replaceOpen ? " editor-find__chevron--open" : ""}`}
                onClick={() => setReplaceOpen((v) => !v)}
                title="Toggle replace"
                type="button"
                aria-label="Toggle replace"
                aria-expanded={replaceOpen}
              >
                <FiChevronRight size={13} />
              </button>
              <div className={`editor-find__field${badRegex ? " editor-find__field--bad" : ""}`}>
                <input
                  ref={findInputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find in SVG"
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="Find"
                />
                <button className={`editor-find__toggle${matchCase ? " editor-find__toggle--on" : ""}`} onClick={() => setMatchCase((v) => !v)} title="Match case" type="button" aria-pressed={matchCase}>Aa</button>
                <button className={`editor-find__toggle${word ? " editor-find__toggle--on" : ""}`} onClick={() => setWord((v) => !v)} title="Whole word" type="button" aria-pressed={word}>ab</button>
                <button className={`editor-find__toggle${regex ? " editor-find__toggle--on" : ""}`} onClick={() => setRegex((v) => !v)} title="Regular expression" type="button" aria-pressed={regex}>.*</button>
              </div>
              <span className="editor-find__count">
                {badRegex ? "Invalid" : searching ? (matches.length ? `${cur + 1}/${matches.length >= MAX_MATCHES ? `${MAX_MATCHES}+` : matches.length}` : "No results") : ""}
              </span>
              <button className="editor-find__btn" onClick={() => step(-1)} disabled={!matches.length} title="Previous match (Shift+Enter)" type="button" aria-label="Previous match"><FiArrowUp size={13} /></button>
              <button className="editor-find__btn" onClick={() => step(1)} disabled={!matches.length} title="Next match (Enter)" type="button" aria-label="Next match"><FiArrowDown size={13} /></button>
              <button className="editor-find__btn" onClick={closeFind} title="Close (Esc)" type="button" aria-label="Close find"><FiX size={13} /></button>
            </div>
            {replaceOpen && (
              <div className="editor-find__row">
                <span className="editor-find__chevron-space" />
                <div className="editor-find__field">
                  <input
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                    placeholder="Replace with"
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="Replace with"
                  />
                </div>
                <button className="editor-find__text-btn" onClick={replaceOne} disabled={!matches.length} title="Replace this match" type="button">Replace</button>
                <button className="editor-find__text-btn" onClick={replaceAll} disabled={!matches.length} title={`Replace all ${matches.length} matches`} type="button">All</button>
              </div>
            )}
          </div>
        )}

        <div className={`editor-toolbar${editorObscured.top && !snippetsOpen ? " editor-toolbar--compact" : ""}`}>
          <button
            className="editor-action-wrap"
            onMouseDown={keepEditorSelection}
            onClick={() => openFind(false)}
            title="Find and replace (Cmd/Ctrl+F)"
            type="button"
            aria-label="Find and replace"
          >
            <span className="editor-action-label" aria-hidden="true">Find</span>
            <span className="editor-action-btn" aria-hidden="true">
              <FiSearch size={14} />
            </span>
          </button>

          {safe && (
            <button
              className="editor-action-wrap editor-action-wrap--danger"
              onMouseDown={keepEditorSelection}
              onClick={() => onClear?.()}
              title="Clear editor"
              type="button"
              aria-label="Clear SVG code"
            >
              <span className="editor-action-label" aria-hidden="true">Clear</span>
              <span className="editor-action-btn" aria-hidden="true">
                <FiTrash2 size={14} />
              </span>
            </button>
          )}

          {safe && (
            <button
              className={`editor-action-wrap${copied ? " editor-action-wrap--active" : ""}`}
              onMouseDown={keepEditorSelection}
              onClick={handleCopy}
              title="Copy SVG code"
              type="button"
              aria-label="Copy SVG source"
            >
              <span className="editor-action-label" aria-hidden="true">
                {copied ? "Copied!" : "Copy SVG"}
              </span>
              <span className="editor-action-btn" aria-hidden="true">
                {copied ? <FiCheck size={14} /> : <FiCopy size={14} />}
              </span>
            </button>
          )}

          <div className="editor-snippets-trigger">
            <button
              ref={snippetsBtnRef}
              className={`editor-action-wrap${snippetsOpen ? " editor-action-wrap--active" : ""}`}
              onMouseDown={keepEditorSelection}
              onClick={() => setSnippetsOpen((o) => !o)}
              title="Insert SVG snippet"
              type="button"
              aria-label="Insert SVG snippet"
            >
              <span className="editor-action-label" aria-hidden="true">Snippets</span>
              <span className="editor-action-btn" aria-hidden="true">
                <FiPlus size={14} />
              </span>
            </button>

            {snippetsOpen && (
              <div ref={snippetsMenuRef} className="editor-snippets-menu">
                {ELEMENT_SNIPPETS.map((s) => (
                  <button key={s.label} className="editor-snippets-item" type="button" onMouseDown={keepEditorSelection} onClick={() => insertSnippet(s.code)}>
                    {s.label}
                  </button>
                ))}
                <button className="editor-snippets-item" type="button" onMouseDown={keepEditorSelection} onClick={() => insertSnippet(GROUP_SKELETON)}>
                  Group (transform + scale)
                </button>
              </div>
            )}
          </div>
        </div>

        {contextMenu && (
          <div
            ref={contextMenuRef}
            className="editor-snippets-menu editor-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y, visibility: contextMenu.measured ? "visible" : "hidden" }}
            role="menu"
            onContextMenu={(e) => e.preventDefault()}
          >
            {contextItems.map((item, i) => (item ? (
              <div
                key={item.action}
                className={`editor-snippets-item editor-context-item${item.disabled ? " editor-context-item--disabled" : ""}`}
                data-ctx-action={item.action}
                data-disabled={item.disabled ? "true" : "false"}
                role="menuitem"
                aria-disabled={item.disabled || undefined}
                tabIndex={-1}
                onPointerDownCapture={handleContextAction}
                onMouseDownCapture={handleContextAction}
              >
                <span>{item.label}</span>
                {item.hint && <span className="editor-context-item__hint">{item.hint}</span>}
              </div>
            ) : (
              <div key={`sep-${i}`} className="editor-context-sep" role="separator" />
            )))}
          </div>
        )}

        {pendingDrop && (
          <div className="editor-merge-backdrop" onClick={() => setPendingDrop(null)}>
            <div className="editor-merge-card" onClick={(e) => e.stopPropagation()} onKeyDown={handleMergeCardKeyDown}>
              <div className="editor-merge-card__header">
                <span className="editor-merge-card__title">
                  <FiGitMerge size={13} />
                  Merge SVG{pendingDrop.name ? `: ${pendingDrop.name}` : ""}
                </span>
                <button className="editor-merge-card__close" onClick={() => setPendingDrop(null)} type="button">
                  <FiX size={12} />
                </button>
              </div>
              <div className="editor-merge-card__body">
                <div className="editor-merge-fields">
                  <label className="editor-merge-field">
                    <FiArrowRight size={12} />
                    <span>X</span>
                    <input type="number" value={txStr} onChange={(e) => setTxStr(e.target.value)} autoFocus />
                  </label>
                  <label className="editor-merge-field">
                    <FiArrowDown size={12} />
                    <span>Y</span>
                    <input type="number" value={tyStr} onChange={(e) => setTyStr(e.target.value)} />
                  </label>
                  <label className="editor-merge-field">
                    <FiMaximize2 size={12} />
                    <span>Scale</span>
                    <input type="number" value={scaleStr} step="0.1" onChange={(e) => setScaleStr(e.target.value)} />
                  </label>
                </div>
                {!mergeValid && <div className="editor-merge-error">Enter valid numbers for X, Y and Scale.</div>}
              </div>
              <div className="editor-merge-card__footer">
                <button className="editor-merge-btn editor-merge-btn--ghost" onClick={() => setPendingDrop(null)} type="button">Cancel</button>
                <button className="editor-merge-btn editor-merge-btn--primary" onClick={handleMergeApply} type="button" disabled={!mergeValid}>Merge</button>
              </div>
            </div>
          </div>
        )}

        {importError && (
          <div className="editor-merge-backdrop" onClick={() => setImportError(null)}>
            <div
              className="editor-merge-card"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Enter") {
                  e.preventDefault();
                  setImportError(null);
                }
              }}
            >
              <div className="editor-merge-card__header">
                <span className="editor-merge-card__title editor-merge-card__title--error">
                  <FiAlertTriangle size={13} />
                  Import failed
                </span>
                <button className="editor-merge-card__close" onClick={() => setImportError(null)} type="button">
                  <FiX size={12} />
                </button>
              </div>
              <div className="editor-merge-card__body">
                <p className="editor-import-error-msg">
                  "{importError}" is not a valid SVG file. Drop an SVG to open or merge it, or a PNG, JPG, WebP, GIF or BMP image to convert it.
                </p>
              </div>
              <div className="editor-merge-card__footer">
                <button className="editor-merge-btn editor-merge-btn--primary" onClick={() => setImportError(null)} type="button" autoFocus>OK</button>
              </div>
            </div>
          </div>
        )}

        {dropping && (
          <div className="editor-drop-overlay" aria-hidden="true">
            {dropKind === "image" ? (
              <div className="editor-drop-zone editor-drop-zone--active">
                <FiImage size={18} />
                <span className="editor-drop-zone__title">Convert image to SVG</span>
                <span className="editor-drop-zone__hint">Opens the converter with live preview</span>
              </div>
            ) : safe.trim() ? (
              <>
                <div className={`editor-drop-zone${dropZone === "replace" ? " editor-drop-zone--active" : ""}`}>
                  <FiUpload size={18} />
                  <span className="editor-drop-zone__title">Upload as new</span>
                  <span className="editor-drop-zone__hint">Replaces the current SVG</span>
                </div>
                <div className={`editor-drop-zone${dropZone === "merge" ? " editor-drop-zone--active" : ""}`}>
                  <FiGitMerge size={18} />
                  <span className="editor-drop-zone__title">Merge</span>
                  <span className="editor-drop-zone__hint">Combine with the current SVG</span>
                </div>
              </>
            ) : (
              <div className="editor-drop-zone editor-drop-zone--active">
                <FiUpload size={18} />
                <span className="editor-drop-zone__title">Drop SVG to open</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
