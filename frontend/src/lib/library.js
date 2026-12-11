import { call } from "./nex.js";

const SEGMENT = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export const MAX_DEPTH = 3;

export function isValidId(id, maxDepth = MAX_DEPTH) {
  const parts = String(id ?? "").split("/");
  return parts.length >= 1 && parts.length <= maxDepth && parts.every((p) => SEGMENT.test(p));
}

export function uniqueCopyName(name, existing) {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  const slash = name.lastIndexOf("/");
  const dir = slash >= 0 ? name.slice(0, slash + 1) : "";
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  let candidate = `${dir}${base}-copy`;
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${dir}${base}-copy${i}`;
  return candidate.length - dir.length > 64 ? `${dir}${base.slice(0, 58)}-copy` : candidate;
}

export function baseName(id) {
  return String(id ?? "").split("/").pop() || "";
}

export const library = {
  list: () => call("lib.list"),
  read: (name) => call("lib.read", { name }),
  write: (name, svg) => call("lib.write", { name, svg }),
  remove: (name) => call("lib.delete", { name }),
  rename: (from, to) => call("lib.rename", { from, to }),
  duplicate: (from, to) => call("lib.duplicate", { from, to }),
  folders: () => call("lib.folders"),
  folderCreate: (name) => call("lib.folderCreate", { name }),
  folderRename: (from, to) => call("lib.folderRename", { from, to }),
  folderDelete: (name) => call("lib.folderDelete", { name }),
  location: () => call("lib.location"),
  importFolder: (path) => call("lib.importFolder", { path }),
  exportFolder: (path) => call("lib.exportFolder", { path }),
};

export function suggestName(fileName) {
  const base = String(fileName ?? "").replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
  const cleaned = base.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[^A-Za-z]+/, "").slice(0, 64);
  return cleaned || "Untitled";
}
