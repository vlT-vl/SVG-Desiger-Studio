import { useCallback, useEffect, useRef, useState } from "react";
import { FiAlertTriangle, FiArrowUp, FiBookOpen, FiCheck, FiChevronDown, FiClock, FiEdit2, FiFolder, FiImage, FiList, FiPlus, FiRefreshCw, FiSquare, FiTrash2, FiX } from "react-icons/fi";
import * as nex from "../lib/nex.js";
import { ai, AI_PROVIDERS } from "../lib/ai.js";
import { base64ToFile, MAX_IMAGES, mimeFromPath, prepareImage } from "../lib/images.js";
import "../styles/Ai.css";

const POLL_MS = 400;
const EDIT_MODES = [[true, "Allow Edits"], [false, "Read only"]];

function Menu({ label, items, onSelect, align = "left", direction = "up", wide = false, disabled = false, icon = null, title, className = "" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e) {
      if (!ref.current?.contains(e.target)) setOpen(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="ai-menu" ref={ref}>
      <button className={`ai-menu__btn${className ? ` ${className}` : ""}`} type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} title={title} aria-haspopup="menu" aria-expanded={open}>
        {icon}
        <span>{label}</span>
        <FiChevronDown size={11} />
      </button>
      {open && (
        <div className={`ai-menu__list ai-menu__list--${align} ai-menu__list--${direction}${wide ? " ai-menu__list--wide" : ""}`} role="menu">
          {items.map((item) => (
            <button
              key={String(item.value)}
              className={`ai-menu__item${item.active ? " ai-menu__item--active" : ""}`}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => { setOpen(false); onSelect(item.value); }}
            >
              {item.icon}
              <span className="ai-menu__text">
                {item.label}
                {item.sub && <small>{item.sub}</small>}
              </span>
              {item.hint && <span className="ai-menu__hint">{item.hint}</span>}
              {item.active && <FiCheck size={12} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function isTextDragIntoField(e) {
  const types = [...(e.dataTransfer?.types ?? [])];
  return Boolean(e.target?.closest?.("textarea, input")) && types.length > 0 && types.every((t) => t.startsWith("text/"));
}

function isImageFile(file) {
  return file.type.startsWith("image/") || Boolean(mimeFromPath(file.name));
}

function renderText(text) {
  const parts = text.split(/```/);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      const code = part.replace(/^[^\n]*\n/, "");
      return <pre key={i} className="ai-code">{code.replace(/\n$/, "")}</pre>;
    }
    return part.trim() ? <p key={i} className="ai-text">{part.trim()}</p> : null;
  });
}

export function AiPanel({ open = true, width, settings, onSettings, detected, detecting, onDetect, libraryPath, fileName, request, onRunFinished }) {
  const provider = AI_PROVIDERS[settings.provider];
  const info = detected?.find((d) => d.id === provider.id);
  const cwd = settings.cwd || libraryPath || "";
  const usingLibrary = Boolean(libraryPath) && cwd === libraryPath;
  const chatKey = `${provider.id}|${cwd}`;

  const [chats, setChats] = useState({});
  const [sessions, setSessions] = useState({});
  const [loaded, setLoaded] = useState({});
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [attachError, setAttachError] = useState("");
  const [run, setRun] = useState(null);
  const [startingKey, setStartingKey] = useState("");
  const [queue, setQueue] = useState([]);
  const sessionsRef = useRef({});
  const chatsRef = useRef({});
  const startingRef = useRef(false);
  const qidRef = useRef(0);
  const [catalogs, setCatalogs] = useState({});

  const runRef = useRef(null);
  const listRef = useRef(null);
  const idsRef = useRef({});
  const [chatMeta, setChatMeta] = useState({});
  const [editing, setEditing] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState(null);
  const catalog = catalogs[provider.id];
  const modelList = catalog?.list ?? null;
  const selectedModel = modelList
    ? (modelList.models.some((m) => m.id === settings.models?.[provider.id]) ? settings.models[provider.id] : modelList.default)
    : "";
  const selectedInfo = modelList?.models.find((m) => m.id === selectedModel);
  const messages = chats[chatKey] ?? [];
  const chatReady = Boolean(loaded[chatKey]);
  const running = run?.key === chatKey || startingKey === chatKey;
  const busy = Boolean(run);
  sessionsRef.current = sessions;
  chatsRef.current = chats;
  const queuedHere = queue.filter((q) => q.key === chatKey);
  const [external, setExternal] = useState(null);

  useEffect(() => {
    if (request?.token) setExternal(request);
  }, [request?.token]);

  useEffect(() => {
    if (!external || !info?.available || !cwd || !selectedModel || !chatReady) return;
    const item = {
      qid: ++qidRef.current,
      key: chatKey,
      providerId: provider.id,
      cwd,
      model: selectedModel,
      edits: true,
      prompt: external.prompt,
      images: external.images ?? [],
      libraryContext: "",
    };
    setExternal(null);
    setQueue((prev) => [...prev, item]);
  }, [external, info?.available, cwd, selectedModel, chatReady, chatKey]);

  useEffect(() => {
    if (!info?.available) return;
    let cancelled = false;
    setCatalogs((prev) => (prev[provider.id]?.list ? prev : { ...prev, [provider.id]: { loading: true } }));
    ai.models(provider.id)
      .then((list) => { if (!cancelled) setCatalogs((prev) => ({ ...prev, [provider.id]: { list } })); })
      .catch(() => { if (!cancelled) setCatalogs((prev) => ({ ...prev, [provider.id]: { error: true } })); });
    return () => { cancelled = true; };
  }, [provider.id, info?.available]);

  useEffect(() => {
    if (!cwd || loaded[chatKey]) return;
    let cancelled = false;
    ai.chatLoad(provider.id, cwd)
      .then((record) => {
        if (cancelled) return;
        if (!idsRef.current[chatKey]) idsRef.current[chatKey] = record.id ?? "";
        setChatMeta((prev) => (prev[chatKey] ? prev : { ...prev, [chatKey]: { title: record.name || record.title || "", custom: Boolean(record.name) } }));
        setChats((prev) => (prev[chatKey] ? prev : { ...prev, [chatKey]: record.messages ?? [] }));
        setSessions((prev) => (prev[chatKey] ? prev : { ...prev, [chatKey]: record.sessionId ?? "" }));
        setLoaded((prev) => ({ ...prev, [chatKey]: true }));
      })
      .catch(() => {
        if (cancelled) return;
        setChats((prev) => (prev[chatKey] ? prev : { ...prev, [chatKey]: [] }));
        setLoaded((prev) => ({ ...prev, [chatKey]: true }));
      });
    return () => { cancelled = true; };
  }, [chatKey, cwd]);

  useEffect(() => {
    function guard(e) {
      if (e.target?.closest?.("textarea, input, [contenteditable]")) return;
      e.preventDefault();
    }
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);

  const savedRef = useRef({});
  const saveQueue = useRef(Promise.resolve());
  useEffect(() => {
    if (!loaded[chatKey] || !cwd) return;
    const messagesNow = chats[chatKey] ?? [];
    const sessionNow = sessions[chatKey] ?? "";
    const signature = JSON.stringify([messagesNow.length, messagesNow[messagesNow.length - 1]?.text?.length ?? 0, sessionNow]);
    if (savedRef.current[chatKey] === undefined) {
      savedRef.current[chatKey] = signature;
      return;
    }
    if (savedRef.current[chatKey] === signature) return;
    savedRef.current[chatKey] = signature;
    const key = chatKey;
    const providerId = provider.id;
    saveQueue.current = saveQueue.current
      .then(() => ai.chatSave(providerId, cwd, idsRef.current[key] ?? "", messagesNow, sessionNow))
      .then((result) => {
        idsRef.current[key] = result?.id ?? "";
        setChatMeta((prev) => ({ ...prev, [key]: { title: result?.title ?? "", custom: Boolean(result?.custom) } }));
      })
      .catch(() => {});
  }, [chats, sessions, loaded, chatKey]);

  const append = useCallback((key, entries) => {
    if (!entries.length) return;
    setChats((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), ...entries] }));
  }, []);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length, running, open]);

  useEffect(() => {
    if (!run) return;
    runRef.current = run;
    let cancelled = false;
    let from = 0;
    const timer = setInterval(async () => {
      try {
        const result = await ai.poll(run.id, from);
        if (cancelled) return;
        from = result.next;
        append(run.key, result.events.map((e) => ({ role: e.kind === "text" ? "assistant" : e.kind, text: e.text })));
        if (result.sessionId) setSessions((prev) => ({ ...prev, [run.key]: result.sessionId }));
        if (result.done) {
          clearInterval(timer);
          setRun(null);
          onRunFinished?.(run.edits);
        }
      } catch {
        if (cancelled) return;
        clearInterval(timer);
        append(run.key, [{ role: "error", text: "Lost contact with the CLI run." }]);
        setRun(null);
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [run?.id]);

  const addFiles = useCallback(async (files) => {
    const images = [...files].filter(isImageFile);
    if (!images.length) {
      if (files.length) setAttachError("Drop an image file (PNG, JPG, GIF or WebP)");
      return;
    }
    setAttachError("");
    for (const file of images) {
      try {
        const prepared = await prepareImage(file);
        let tooMany = false;
        setAttachments((prev) => {
          if (prev.length >= MAX_IMAGES) {
            tooMany = true;
            return prev;
          }
          return [...prev, prepared];
        });
        if (tooMany) {
          setAttachError(`At most ${MAX_IMAGES} images per message`);
          break;
        }
      } catch {
        setAttachError("That image could not be read");
      }
    }
  }, []);

  async function pickImage() {
    try {
      const result = await nex.dialog.open({
        title: "Attach an image",
        filters: [{ name: "Images", patterns: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.webp"] }, { name: "All files", patterns: ["*"] }],
      });
      const path = result?.canceled ? null : typeof result === "string" ? result : result?.paths?.[0] ?? result?.path;
      const type = path ? mimeFromPath(path) : "";
      if (!path || !type) return;
      const { data } = await nex.fs.read(path, "base64");
      await addFiles([base64ToFile(data, path.split(/[\\/]/).pop(), type)]);
    } catch {
      setAttachError("That image could not be read");
    }
  }

  function onPaste(e) {
    const files = [...(e.clipboardData?.files ?? [])].filter(isImageFile);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  }

  function droppedFiles(dataTransfer) {
    const files = [...(dataTransfer?.files ?? [])];
    if (files.length) return files;
    return [...(dataTransfer?.items ?? [])].filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean);
  }

  function buildItem() {
    const prompt = draft.trim();
    if ((!prompt && !attachments.length) || !info?.available || !cwd || !selectedModel || !chatReady) return null;
    return {
      qid: ++qidRef.current,
      key: chatKey,
      providerId: provider.id,
      cwd,
      model: selectedModel,
      edits: settings.edits,
      prompt,
      images: attachments,
      libraryContext: usingLibrary && fileName ? fileName : "",
    };
  }

  function clearComposer() {
    setDraft("");
    setAttachments([]);
    setAttachError("");
  }

  function enqueue() {
    const item = buildItem();
    if (!item) return;
    clearComposer();
    setQueue((prev) => [...prev, item]);
  }

  async function send() {
    const item = buildItem();
    if (!item) return;
    const active = runRef.current;
    if (!run || !active) {
      enqueue();
      return;
    }
    clearComposer();
    if (active.provider === "claude" && active.key === chatKey) {
      try {
        await ai.send(active.id, item.prompt, item.images.map((a) => ({ data: a.data })));
        append(chatKey, [{ role: "user", text: item.prompt, images: item.images.map((a) => a.thumb) }]);
        return;
      } catch {}
      setQueue((prev) => [...prev, item]);
      return;
    }
    setQueue((prev) => [item, ...prev]);
    await ai.stop(active.id).catch(() => {});
  }

  async function startItem(item) {
    startingRef.current = true;
    setStartingKey(item.key);
    const first = (chatsRef.current[item.key] ?? []).length === 0 || !sessionsRef.current[item.key];
    const text = item.prompt || "Please look at the attached image(s).";
    let payload = text;
    if (first && item.libraryContext) {
      payload = `Context: this folder is a library of SVG files stored as <id>.svg (ids may contain up to two folder levels, e.g. icons/brand/Logo). The file currently open in the editor is "${item.libraryContext}" (${item.libraryContext}.svg).\n\n${text}`;
    }
    append(item.key, [{ role: "user", text: item.prompt, images: item.images.map((a) => a.thumb) }]);
    try {
      const { id } = await ai.start({
        provider: item.providerId,
        prompt: payload,
        cwd: item.cwd,
        edits: item.edits,
        model: item.model,
        sessionId: sessionsRef.current[item.key] ?? "",
        images: item.images.map((a) => ({ data: a.data })),
      });
      setRun({ id, key: item.key, provider: item.providerId, edits: item.edits });
    } catch (e) {
      append(item.key, [{ role: "error", text: String(e?.message ?? "Unable to start the CLI") }]);
    } finally {
      startingRef.current = false;
      setStartingKey("");
      setQueue((prev) => [...prev]);
    }
  }

  useEffect(() => {
    if (run || startingRef.current || !queue.length) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    startItem(next);
  }, [run, queue]);

  async function stop() {
    setQueue([]);
    if (runRef.current) await ai.stop(runRef.current.id).catch(() => {});
  }

  function resetChat(key) {
    idsRef.current[key] = "";
    setChatMeta((prev) => ({ ...prev, [key]: { title: "", custom: false } }));
    savedRef.current[key] = JSON.stringify([0, 0, ""]);
    setChats((prev) => ({ ...prev, [key]: [] }));
    setSessions((prev) => ({ ...prev, [key]: "" }));
    setAttachments([]);
  }

  function newChat() {
    if (busy) return;
    ai.chatNew(provider.id, cwd).catch(() => {});
    resetChat(chatKey);
    setHistoryOpen(false);
  }

  async function toggleHistory() {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setHistory(null);
    try {
      setHistory(await ai.chatList(provider.id));
    } catch {
      setHistory([]);
    }
  }

  async function commitRename(target, value) {
    setEditing(null);
    const name = value.trim();
    try {
      const result = await ai.chatRename(target.id, name);
      if (target.scope === "history") {
        setHistory((prev) => (prev ?? []).map((c) => (c.id === target.id ? { ...c, title: result.title, custom: result.custom } : c)));
      }
      for (const [key, id] of Object.entries(idsRef.current)) {
        if (id === target.id) setChatMeta((prev) => ({ ...prev, [key]: { title: result.title, custom: result.custom } }));
      }
    } catch {}
  }

  async function openChat(summary) {
    if (busy) return;
    try {
      const record = await ai.chatOpen(provider.id, summary.id);
      const key = `${provider.id}|${record.cwd}`;
      idsRef.current[key] = record.id;
      setChatMeta((prev) => ({ ...prev, [key]: { title: record.name || record.title || "", custom: Boolean(record.name) } }));
      savedRef.current[key] = JSON.stringify([record.messages.length, record.messages[record.messages.length - 1]?.text?.length ?? 0, record.sessionId ?? ""]);
      setChats((prev) => ({ ...prev, [key]: record.messages ?? [] }));
      setSessions((prev) => ({ ...prev, [key]: record.sessionId ?? "" }));
      setLoaded((prev) => ({ ...prev, [key]: true }));
      setAttachments([]);
      setHistoryOpen(false);
      onSettings({ cwd: record.cwd === libraryPath ? "" : record.cwd });
    } catch {
      setHistory((prev) => (prev ?? []).filter((c) => c.id !== summary.id));
    }
  }

  async function deleteChat(summary) {
    try {
      await ai.chatDelete(summary.id);
    } catch {}
    setHistory((prev) => (prev ?? []).filter((c) => c.id !== summary.id));
    for (const [key, id] of Object.entries(idsRef.current)) {
      if (id === summary.id) resetChat(key);
    }
  }

  async function chooseFolder() {
    try {
      const result = await nex.dialog.open({ title: "Working directory", directory: true });
      const path = result?.canceled ? null : typeof result === "string" ? result : result?.paths?.[0] ?? result?.path;
      if (path) onSettings({ cwd: path });
    } catch {}
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (e.altKey) enqueue();
      else send();
    }
  }

  const modelItems = (modelList?.models ?? []).map((m) => ({
    value: m.id,
    label: m.label,
    sub: m.description,
    hint: m.id === modelList.default ? "default" : "",
    active: m.id === selectedModel,
  }));
  const modeItems = EDIT_MODES.map(([value, label]) => ({ value, label, active: settings.edits === value }));
  const ProviderIcon = provider.Icon;
  const currentTitle = chatMeta[chatKey]?.title ?? "";
  const currentChatId = idsRef.current[chatKey] ?? "";
  const canSend = (draft.trim() || attachments.length) && info?.available && cwd && selectedModel && chatReady;

  return (
    <aside
      className={`ai${dragging ? " ai--dragging" : ""}`}
      aria-label={`${provider.label} assistant`}
      style={{ ...(width ? { "--ai-panel-w": `${width}px` } : {}), ...(open ? {} : { display: "none" }) }}
      onDragEnter={(e) => { if (isTextDragIntoField(e)) return; e.preventDefault(); setDragging(true); }}
      onDragOver={(e) => {
        if (isTextDragIntoField(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={(e) => {
        if (isTextDragIntoField(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
        addFiles(droppedFiles(e.dataTransfer));
      }}
    >
      <div className="ai__header">
        <div className="ai__pills" role="radiogroup" aria-label="Assistant">
          {Object.values(AI_PROVIDERS).map(({ id, label, Icon }) => {
            const d = detected?.find((x) => x.id === id);
            const active = id === provider.id;
            return (
              <button
                key={id}
                className={`ai__pill${active ? " ai__pill--active" : ""}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => { if (!active) onSettings({ provider: id }); }}
                title={d ? (d.available ? `${label} ${d.version}` : `${label} — CLI not found`) : label}
              >
                <Icon size={13} />
                <span>{label}</span>
                {d && <span className={`ai__pill-dot${d.available ? " ai__pill-dot--on" : ""}`} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {editing?.scope === "header" ? (
          <input
            className="ai__rename"
            autoFocus
            defaultValue={editing.value}
            maxLength={80}
            spellCheck={false}
            aria-label="Chat name"
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commitRename(editing, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setEditing(null);
            }}
          />
        ) : (
          <button
            className={`ai__doc ai__doc--btn${currentTitle ? "" : " ai__doc--empty"}`}
            type="button"
            disabled={!currentChatId}
            onClick={() => setEditing({ scope: "header", id: currentChatId, value: currentTitle })}
            title={currentChatId ? `${currentTitle} — click to rename` : "Send a message to name this chat"}
          >
            {currentTitle || "New chat"}
            {currentChatId && <FiEdit2 size={10} aria-hidden="true" />}
          </button>
        )}
        <button className={`ai__icon-btn${historyOpen ? " ai__icon-btn--on" : ""}`} type="button" onClick={toggleHistory} title={`${provider.label} chat history`} aria-expanded={historyOpen}>
          <FiClock size={14} />
        </button>
        <button className="ai__icon-btn" type="button" onClick={newChat} disabled={busy} title="New chat (the current one stays in the history)">
          <FiPlus size={15} />
        </button>
        {historyOpen && (
          <div className="ai-history" role="dialog" aria-label={`${provider.label} chat history`}>
            <div className="ai-history__title">{provider.label} history</div>
            {history === null && <div className="ai-history__empty">Loading…</div>}
            {history?.length === 0 && <div className="ai-history__empty">No saved chats yet.</div>}
            <div className="ai-history__list">
              {(history ?? []).map((c) => (
                <div key={c.id} className={`ai-history__item${idsRef.current[chatKey] === c.id ? " ai-history__item--current" : ""}`}>
                  {editing?.scope === "history" && editing.id === c.id ? (
                    <input
                      className="ai__rename ai__rename--row"
                      autoFocus
                      defaultValue={editing.value}
                      maxLength={80}
                      spellCheck={false}
                      aria-label="Chat name"
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => commitRename(editing, e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setEditing(null);
                      }}
                    />
                  ) : (
                    <button type="button" className="ai-history__open" onClick={() => openChat(c)} disabled={busy} title={c.cwd}>
                      <span className="ai-history__name">{c.title}</span>
                      <span className="ai-history__meta">
                        {new Date(c.updated).toLocaleString([], { dateStyle: "short", timeStyle: "short" })} · {c.cwd.split(/[\\/]/).filter(Boolean).pop() ?? "/"} · {c.messages}
                      </span>
                    </button>
                  )}
                  <button type="button" className="ai-history__rename" onClick={() => setEditing({ scope: "history", id: c.id, value: c.title })} title="Rename this chat" aria-label="Rename this chat">
                    <FiEdit2 size={12} />
                  </button>
                  <button type="button" className="ai-history__delete" onClick={() => deleteChat(c)} title="Delete this chat" aria-label="Delete this chat">
                    <FiTrash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="ai__cwd">
        <FiFolder size={12} />
        <span className="ai__cwd-path" title={cwd || "No working directory"}>{cwd || "No working directory"}</span>
        {!usingLibrary && libraryPath && (
          <button className="ai__link" type="button" onClick={() => onSettings({ cwd: "" })} title="Use the SVG library folder" disabled={busy}>
            <FiBookOpen size={11} />
          </button>
        )}
        <button className="ai__link" type="button" onClick={chooseFolder} disabled={busy} title="Choose the working directory">
          Change
        </button>
      </div>

      <div className="ai__chat">
        {selectedInfo && <div className="ai__model-float" title={selectedInfo.id}>{selectedInfo.label}</div>}
        <div className="ai__list" ref={listRef}>
          {detecting && !detected && <div className="ai__empty">Looking for the CLIs…</div>}

          {detected && !info?.available && (
            <div className="ai__notice">
              <FiAlertTriangle size={16} />
              <div>
                <strong>{provider.label} CLI not found.</strong>
                <p>Install it and make sure <code>{provider.command}</code> is available, then search again.</p>
                <button className="ai__link ai__link--solid" type="button" onClick={onDetect} disabled={detecting}>
                  <FiRefreshCw size={11} /> Search again
                </button>
              </div>
            </div>
          )}

          {info?.available && messages.length === 0 && (
            <div className="ai__empty">
              <ProviderIcon size={26} />
              <p>Ask about this SVG, or ask for edits.</p>
              <small>
                {usingLibrary
                  ? "Working in the SVG library — save the file first so the assistant can see it."
                  : "Working in the folder above."}
                {" "}Paste, drop or attach screenshots to show it what you see.
              </small>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`ai-msg ai-msg--${m.role}`}>
              {m.role === "user" && m.images?.length > 0 && (
                <div className="ai-msg__images">
                  {m.images.map((src, n) => <img key={n} src={src} alt="Attached screenshot" />)}
                </div>
              )}
              {m.role === "assistant" ? renderText(m.text) : m.text}
            </div>
          ))}

          {running && <div className="ai-msg ai-msg--working"><span className="ai-dots" aria-hidden="true" /> Working…</div>}
        </div>
        {dragging && <div className="ai__drop">Drop images to attach</div>}
      </div>

      <div className="ai__composer">
        {attachments.length > 0 && (
          <div className="ai__attachments">
            {attachments.map((a) => (
              <div key={a.id} className="ai__thumb" title={a.name}>
                <img src={a.thumb} alt={a.name} />
                <button type="button" onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))} aria-label={`Remove ${a.name}`}>
                  <FiX size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        {queuedHere.length > 0 && (
          <div className="ai__queue" aria-label="Queued messages">
            {queuedHere.map((q, i) => (
              <div key={q.qid} className="ai__queue-item" title={q.prompt}>
                <span className="ai__queue-n">{i + 1}</span>
                <span className="ai__queue-text">{q.prompt || `${q.images.length} image(s)`}</span>
                <button type="button" onClick={() => setQueue((prev) => prev.filter((x) => x.qid !== q.qid))} aria-label="Remove queued message">
                  <FiX size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        {attachError && <div className="ai__attach-error" role="alert">{attachError}</div>}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={info?.available ? "Ask about this SVG, or ask for edits…" : "This assistant's CLI was not found on this computer"}
          disabled={!info?.available}
          rows={2}
          spellCheck={false}
          aria-label="Message"
        />
        <div className="ai__composer-bar">
          <Menu
            label={selectedInfo?.label ?? (catalog?.error ? "Models unavailable" : "Loading…")}
            items={modelItems}
            onSelect={(model) => onSettings({ models: { ...settings.models, [provider.id]: model } })}
            wide
            disabled={busy || !modelItems.length}
            title={selectedInfo ? `${selectedInfo.id} — messages are sent with exactly this model` : "Model"}
          />
          <button className="ai__icon-btn" type="button" onClick={pickImage} disabled={!info?.available || attachments.length >= MAX_IMAGES} title="Attach an image (or paste / drop one)">
            <FiImage size={14} />
          </button>
          <span className="ai__spacer" />
          <Menu
            label={settings.edits ? "Allow Edits" : "Read only"}
            items={modeItems}
            onSelect={(edits) => onSettings({ edits })}
            align="right"
            disabled={busy}
            title="What the assistant may do in the working directory"
          />
          {busy && (
            <button className="ai__send ai__send--stop" type="button" onClick={stop} title="Stop (also discards queued messages)">
              <FiSquare size={12} />
            </button>
          )}
          {busy && (
            <button className="ai__icon-btn" type="button" onClick={enqueue} disabled={!canSend} title="Queue — send after the assistant is done (Alt+Enter)">
              <FiList size={14} />
            </button>
          )}
          <button className="ai__send" type="button" onClick={send} disabled={!canSend} title={busy ? (provider.id === "claude" ? "Send now — redirects the assistant while it works (Enter)" : "Send now — interrupts the current run and continues the conversation (Enter)") : "Send (Enter)"}>
            <FiArrowUp size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
