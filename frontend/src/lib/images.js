export const MAX_IMAGES = 4;

const MAX_SIDE = 1600;
const THUMB_SIDE = 160;
const PNG_LIMIT = 2.5 * 1024 * 1024;

const MIME_BY_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export function mimeFromPath(path) {
  const ext = String(path).split(".").pop().toLowerCase();
  return MIME_BY_EXT[ext] ?? "";
}

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawScaled(source, maxSide, background) {
  const width = source.width || source.naturalWidth;
  const height = source.height || source.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), type, quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function prepareImage(file) {
  const bitmap = await decode(file);
  let blob = await toBlob(drawScaled(bitmap, MAX_SIDE, null), "image/png");
  if (blob.size > PNG_LIMIT) blob = await toBlob(drawScaled(bitmap, MAX_SIDE, "#ffffff"), "image/jpeg", 0.88);
  const thumb = drawScaled(bitmap, THUMB_SIDE, "#ffffff").toDataURL("image/jpeg", 0.72);
  bitmap.close?.();
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || "screenshot",
    thumb,
    data: await blobToBase64(blob),
  };
}

export function base64ToFile(base64, name, type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type });
}
