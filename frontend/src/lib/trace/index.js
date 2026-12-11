import { traceImage } from "./trace.js";

export { TRACE_DEFAULTS } from "./trace.js";

export const IMAGE_PATTERNS = ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.gif", "*.bmp"];

const IMAGE_MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp" };

export function imageMime(name) {
  const ext = String(name ?? "").split(".").pop().toLowerCase();
  return IMAGE_MIME[ext] ?? "";
}

export function isImageFile(file) {
  return Boolean(file) && (/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type) || Boolean(imageMime(file.name)));
}

export function base64ToBlob(base64, type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function decode(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {}
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function loadImage(blob) {
  const source = await decode(blob);
  const width = source.width || source.naturalWidth;
  const height = source.height || source.naturalHeight;
  if (!width || !height) throw new Error("empty image");
  const preview = URL.createObjectURL(blob);
  return { source, width, height, preview };
}

export function rasterize(loaded, maxSide) {
  const { source, width, height } = loaded;
  const ratio = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data, scale: width / w, originalWidth: width, originalHeight: height };
}

let worker = null;
let workerFailed = false;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker || workerFailed) return worker;
  try {
    worker = new Worker(new URL("./trace.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const job = pending.get(e.data.id);
      if (!job) return;
      pending.delete(e.data.id);
      if (e.data.error) job.reject(new Error(e.data.error));
      else job.resolve(e.data.result);
    };
    worker.onerror = () => {
      workerFailed = true;
      worker?.terminate();
      worker = null;
      for (const [, job] of pending) job.fallback();
      pending.clear();
    };
  } catch {
    workerFailed = true;
    worker = null;
  }
  return worker;
}

function runInline(image, options) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(traceImage(image, options));
      } catch (error) {
        reject(error);
      }
    }, 0);
  });
}

export function trace(image, options) {
  const w = getWorker();
  if (!w) return runInline(image, options);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, fallback: () => runInline(image, options).then(resolve, reject) });
    w.postMessage({ id, image: { ...image, data: image.data }, options });
  });
}
