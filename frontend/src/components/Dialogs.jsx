import { useEffect, useRef, useState } from "react";
import { FiX } from "react-icons/fi";
import { MAX_DEPTH, isValidId } from "../lib/library.js";
import "../styles/Library.css";

function Backdrop({ onClose, children }) {
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dlg-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function NameDialog({ title, initial = "", existing = [], confirmLabel = "Save", kind = "file", onSubmit, onCancel }) {
  const folder = kind === "folder";
  const depth = folder ? MAX_DEPTH - 1 : MAX_DEPTH;
  const [value, setValue] = useState(initial);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const trimmed = value.trim();
  let error = "";
  if (trimmed && !isValidId(trimmed, depth)) {
    error = folder
      ? `Letters, digits, - or _ (start with a letter). Folders can be nested up to ${depth} levels (parent/child).`
      : "Letters, digits, - or _ (start with a letter). Use folder/Name to group, up to 3 levels.";
  } else if (trimmed && trimmed !== initial && existing.some((n) => n.toLowerCase() === trimmed.toLowerCase())) {
    error = folder ? "A folder with this name already exists." : "A file with this name already exists.";
  }
  const valid = trimmed && !error;

  function submit(e) {
    e.preventDefault();
    if (valid) onSubmit(trimmed);
  }

  return (
    <Backdrop onClose={onCancel}>
      <form className="dlg-card" onSubmit={submit} role="dialog" aria-label={title}>
        <div className="dlg-card__header">
          <span className="dlg-card__title">{title}</span>
          <button className="dlg-card__close" type="button" onClick={onCancel} aria-label="Close">
            <FiX size={14} />
          </button>
        </div>
        <div className="dlg-card__body">
          <label className="dlg-field">
            <span>{folder ? "Folder path — use parent/child to nest or move it" : "Name — use folder/Name to place it in a folder"}</span>
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder={folder ? "my-folder" : "MyIcon"}
            />
          </label>
          {error && <div className="dlg-error" role="alert">{error}</div>}
        </div>
        <div className="dlg-card__footer">
          <button className="dlg-btn dlg-btn--ghost" type="button" onClick={onCancel}>Cancel</button>
          <button className="dlg-btn dlg-btn--primary" type="submit" disabled={!valid}>{confirmLabel}</button>
        </div>
      </form>
    </Backdrop>
  );
}

export function ConfirmDialog({ title, message, actions, onCancel }) {
  return (
    <Backdrop onClose={onCancel}>
      <div className="dlg-card" role="alertdialog" aria-label={title}>
        <div className="dlg-card__header">
          <span className="dlg-card__title">{title}</span>
          <button className="dlg-card__close" type="button" onClick={onCancel} aria-label="Close">
            <FiX size={14} />
          </button>
        </div>
        <div className="dlg-card__body">
          <p className="dlg-message">{message}</p>
        </div>
        <div className="dlg-card__footer">
          {actions.map((action) => (
            <button
              key={action.label}
              className={`dlg-btn dlg-btn--${action.kind ?? "ghost"}`}
              type="button"
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </Backdrop>
  );
}
