import { useEffect, useMemo, useState } from "react";
import { FiBookOpen, FiChevronRight, FiCircle, FiCopy, FiDownload, FiEdit2, FiFilePlus, FiFolder, FiFolderPlus, FiSearch, FiTrash2, FiUpload } from "react-icons/fi";
import "../styles/Library.css";

const DRAG_TYPE = "application/x-sds-file";

function buildTree(items, folders) {
  const root = { path: "", folders: new Map(), items: [], count: 0 };
  for (const dir of folders) {
    let node = root;
    let path = "";
    for (const part of dir.split("/")) {
      path = path ? `${path}/${part}` : part;
      if (!node.folders.has(part)) node.folders.set(part, { path, name: part, folders: new Map(), items: [], count: 0 });
      node = node.folders.get(part);
    }
  }
  for (const item of items) {
    const parts = item.name.split("/");
    let node = root;
    node.count++;
    let path = "";
    for (const part of parts.slice(0, -1)) {
      path = path ? `${path}/${part}` : part;
      if (!node.folders.has(part)) node.folders.set(part, { path, name: part, folders: new Map(), items: [], count: 0 });
      node = node.folders.get(part);
      node.count++;
    }
    node.items.push(item);
  }
  return root;
}

function ancestors(name) {
  const parts = (name ?? "").split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

export function LibraryPanel({ items, folders = [], expandReq, currentName, dirty, loading, onOpen, onNew, onRename, onDuplicate, onMove, onNewFolder, onRenameFolder, onDeleteFolder, onDelete, onReveal, onImportLibrary, onExportLibrary }) {
  const [confirming, setConfirming] = useState(null);
  const [open, setOpen] = useState(() => new Set(ancestors(currentName)));
  const [query, setQuery] = useState("");
  const [dropTarget, setDropTarget] = useState(null);

  useEffect(() => {
    if (!currentName) return;
    setOpen((prev) => {
      const next = new Set(prev);
      ancestors(currentName).forEach((p) => next.add(p));
      return next.size === prev.size ? prev : next;
    });
  }, [currentName]);

  useEffect(() => {
    if (!expandReq?.paths?.length) return;
    setOpen((prev) => {
      const next = new Set(prev);
      expandReq.paths.forEach((p) => next.add(p));
      return next;
    });
  }, [expandReq]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => (q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items), [items, q]);
  const tree = useMemo(() => buildTree(visible, q ? [] : folders), [visible, folders, q]);

  function toggle(path) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }

  function dragOver(e, target) {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (dropTarget !== target) setDropTarget(target);
  }

  function dropOn(e, folderPath) {
    const name = e.dataTransfer.getData(DRAG_TYPE);
    setDropTarget(null);
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    const base = name.split("/").pop();
    onMove(name, folderPath ? `${folderPath}/${base}` : base);
  }

  function handleDelete(name, run = () => onDelete(name)) {
    if (confirming === name) {
      setConfirming(null);
      run();
    } else {
      setConfirming(name);
    }
  }

  function renderItem(item, depth) {
    const active = item.name === currentName;
    return (
      <div
        key={item.name}
        className={`lib__item${active ? " lib__item--active" : ""}`}
        style={{ "--depth": depth }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, item.name);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => setDropTarget(null)}
      >
        <button className="lib__open" onClick={() => onOpen(item.name)} title={item.name} type="button">
          <span className="lib__name">{item.base}</span>
          {active && dirty && <FiCircle className="lib__dirty" size={7} aria-label="Unsaved changes" />}
        </button>
        <div className="lib__row-actions">
          <button className="lib__icon-btn lib__icon-btn--row" onClick={() => onDuplicate(item.name)} title="Duplicate" type="button">
            <FiCopy size={12} />
          </button>
          <button className="lib__icon-btn lib__icon-btn--row" onClick={() => onRename(item.name)} title="Rename or move" type="button">
            <FiEdit2 size={12} />
          </button>
          <button
            className={`lib__icon-btn lib__icon-btn--row lib__icon-btn--danger${confirming === item.name ? " lib__icon-btn--armed" : ""}`}
            onClick={() => handleDelete(item.name)}
            title={confirming === item.name ? "Click again to delete" : "Delete"}
            type="button"
          >
            {confirming === item.name ? <span>Delete?</span> : <FiTrash2 size={12} />}
          </button>
        </div>
      </div>
    );
  }

  function renderNode(node, depth) {
    const folders = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {folders.map((folder) => {
          const expanded = q ? true : open.has(folder.path);
          return (
            <div key={folder.path}>
              <div
                className={`lib__folder-row${dropTarget === folder.path ? " lib__folder-row--drop" : ""}`}
                onDragOver={(e) => dragOver(e, folder.path)}
                onDragLeave={() => setDropTarget((t) => (t === folder.path ? null : t))}
                onDrop={(e) => dropOn(e, folder.path)}
              >
                <button className="lib__folder" style={{ "--depth": depth }} onClick={() => toggle(folder.path)} type="button" aria-expanded={expanded} title={folder.path}>
                  <FiChevronRight size={12} className={`lib__chevron${expanded ? " lib__chevron--open" : ""}`} />
                  <FiFolder size={12} />
                  <span className="lib__name">{folder.name}</span>
                  <span className="lib__folder-count">{folder.count}</span>
                </button>
                <div className="lib__row-actions">
                  {!q && depth < 2 && (
                    <button className="lib__icon-btn lib__icon-btn--row" onClick={() => onNewFolder(folder.path)} title="New subfolder" type="button">
                      <FiFolderPlus size={12} />
                    </button>
                  )}
                  {!q && (
                    <button className="lib__icon-btn lib__icon-btn--row" onClick={() => onRenameFolder(folder.path)} title="Rename or move folder" type="button">
                      <FiEdit2 size={12} />
                    </button>
                  )}
                  {!q && folder.count === 0 && folder.folders.size === 0 && (
                    <button
                      className={`lib__icon-btn lib__icon-btn--row lib__icon-btn--danger${confirming === `dir:${folder.path}` ? " lib__icon-btn--armed" : ""}`}
                      onClick={() => handleDelete(`dir:${folder.path}`, () => onDeleteFolder(folder.path))}
                      title={confirming === `dir:${folder.path}` ? "Click again to delete" : "Delete empty folder"}
                      type="button"
                    >
                      {confirming === `dir:${folder.path}` ? <span>Delete?</span> : <FiTrash2 size={12} />}
                    </button>
                  )}
                </div>
              </div>
              {expanded && renderNode(folder, depth + 1)}
            </div>
          );
        })}
        {node.items.map((item) => renderItem(item, depth))}
      </>
    );
  }

  return (
    <aside className="lib" aria-label="SVG library">
      <div className="lib__header">
        <FiBookOpen size={14} />
        <span className="lib__title">Library</span>
        <span className="lib__count">{items.length}</span>
        <div className="lib__actions">
          <button className="lib__icon-btn" onClick={onNew} title="New SVG" type="button">
            <FiFilePlus size={14} />
          </button>
          <button className="lib__icon-btn" onClick={() => onNewFolder("")} title="New folder" type="button">
            <FiFolderPlus size={14} />
          </button>
          <button className="lib__icon-btn" onClick={onImportLibrary} title="Import a library folder (with index.json)" type="button">
            <FiDownload size={14} />
          </button>
          <button className="lib__icon-btn" onClick={onExportLibrary} title="Export the whole library with its index" type="button">
            <FiUpload size={14} />
          </button>
          <button className="lib__icon-btn" onClick={onReveal} title="Open the libreria folder" type="button">
            <FiFolder size={14} />
          </button>
        </div>
      </div>

      {items.length > 6 && (
        <label className="lib__search">
          <FiSearch size={12} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or folder" spellCheck={false} />
        </label>
      )}

      <div
        className={`lib__list${dropTarget === "" ? " lib__list--drop" : ""}`}
        onMouseLeave={() => setConfirming(null)}
        onDragOver={(e) => dragOver(e, "")}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDropTarget(null); }}
        onDrop={(e) => dropOn(e, "")}
      >
        {!loading && items.length === 0 && folders.length === 0 && (
          <div className="lib__empty">
            No SVG files yet.
            <br />
            Create one with <strong>New</strong>, then <strong>Save</strong>, or import a library folder.
          </div>
        )}
        {q && visible.length === 0 && <div className="lib__empty">No match.</div>}
        {renderNode(tree, 0)}
      </div>
    </aside>
  );
}
