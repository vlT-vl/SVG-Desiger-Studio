export const TRACE_DEFAULTS = {
  colors: 16,
  detail: 70,
  smooth: 50,
  noise: 6,
  gradients: "on",
  background: "keep",
  resolution: 1024,
};

const SAMPLE_LIMIT = 30000;
const ALPHA_MIN = 24;
const GRADIENT_MIN_DELTA = 18;
const KMEANS_ITERATIONS = 10;
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

function toLab(r, g, b, a) {
  const R = LIN[r];
  const G = LIN[g];
  const B = LIN[b];
  const x = labF((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = labF(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = labF((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z), (a / 255) * 60];
}

function dist4(p, q) {
  return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 + (p[3] - q[3]) ** 2;
}

function quantize(data, visible, count, k) {
  const rand = seededRandom(0x5d5);
  const step = Math.max(1, Math.floor(count / SAMPLE_LIMIT));
  const samples = [];
  for (let i = 0, seen = 0; i < visible.length; i++) {
    if (!visible[i]) continue;
    if (seen++ % step === 0) samples.push(toLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]));
  }
  const n = samples.length;
  if (!n) return [];
  const centers = [samples[Math.floor(rand() * n)].slice()];
  const dist = new Float64Array(n).fill(Infinity);
  while (centers.length < k) {
    const c = centers[centers.length - 1];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = dist4(samples[i], c);
      if (d < dist[i]) dist[i] = d;
      total += dist[i];
    }
    if (total === 0) break;
    let target = rand() * total;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      target -= dist[i];
      if (target <= 0) {
        pick = i;
        break;
      }
    }
    centers.push(samples[pick].slice());
  }
  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const p = samples[i];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist4(p, centers[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      const s = sums[best];
      s[0] += p[0];
      s[1] += p[1];
      s[2] += p[2];
      s[3] += p[3];
      s[4]++;
    }
    let moved = 0;
    for (let c = 0; c < centers.length; c++) {
      const s = sums[c];
      if (!s[4]) continue;
      const next = [s[0] / s[4], s[1] / s[4], s[2] / s[4], s[3] / s[4]];
      moved += Math.abs(next[0] - centers[c][0]) + Math.abs(next[1] - centers[c][1]) + Math.abs(next[2] - centers[c][2]) + Math.abs(next[3] - centers[c][3]);
      centers[c] = next;
    }
    if (moved < 0.2) break;
  }
  const merged = [];
  for (const c of centers) {
    if (!merged.some((m) => dist4(m, c) < 4)) merged.push(c);
  }
  return merged;
}

function assignLabels(data, visible, centers, transparent) {
  const labels = new Int16Array(visible.length);
  const cache = new Map();
  for (let i = 0; i < visible.length; i++) {
    if (!visible[i]) {
      labels[i] = transparent;
      continue;
    }
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3];
    const key = ((r << 16) | (g << 8) | b) * 256 + a;
    let best = cache.get(key);
    if (best === undefined) {
      const lab = toLab(r, g, b, a);
      let bestD = Infinity;
      best = 0;
      for (let c = 0; c < centers.length; c++) {
        const d = dist4(lab, centers[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      cache.set(key, best);
    }
    labels[i] = best;
  }
  return labels;
}

function despeckle(labels, width, height, minArea, labelCount) {
  if (minArea <= 1) return;
  const size = width * height;
  const seen = new Uint8Array(size);
  const queue = new Int32Array(size);
  const votes = new Int32Array(labelCount);
  for (let start = 0; start < size; start++) {
    if (seen[start]) continue;
    const label = labels[start];
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0 && !seen[p - 1] && labels[p - 1] === label) { seen[p - 1] = 1; queue[tail++] = p - 1; }
      if (x < width - 1 && !seen[p + 1] && labels[p + 1] === label) { seen[p + 1] = 1; queue[tail++] = p + 1; }
      if (y > 0 && !seen[p - width] && labels[p - width] === label) { seen[p - width] = 1; queue[tail++] = p - width; }
      if (y < height - 1 && !seen[p + width] && labels[p + width] === label) { seen[p + width] = 1; queue[tail++] = p + width; }
    }
    if (tail >= minArea) continue;
    votes.fill(0);
    for (let i = 0; i < tail; i++) {
      const p = queue[i];
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0 && labels[p - 1] !== label) votes[labels[p - 1]]++;
      if (x < width - 1 && labels[p + 1] !== label) votes[labels[p + 1]]++;
      if (y > 0 && labels[p - width] !== label) votes[labels[p - width]]++;
      if (y < height - 1 && labels[p + width] !== label) votes[labels[p + width]]++;
    }
    let best = -1;
    let bestVotes = 0;
    for (let l = 0; l < labelCount; l++) {
      if (votes[l] > bestVotes) {
        bestVotes = votes[l];
        best = l;
      }
    }
    if (best < 0) continue;
    for (let i = 0; i < tail; i++) labels[queue[i]] = best;
  }
}

function borderLabel(labels, width, height, transparent) {
  const counts = new Map();
  const add = (l) => { if (l !== transparent) counts.set(l, (counts.get(l) ?? 0) + 1); };
  for (let x = 0; x < width; x++) {
    add(labels[x]);
    add(labels[(height - 1) * width + x]);
  }
  for (let y = 1; y < height - 1; y++) {
    add(labels[y * width]);
    add(labels[y * width + width - 1]);
  }
  let best = -1;
  let bestCount = 0;
  for (const [l, c] of counts) {
    if (c > bestCount) {
      bestCount = c;
      best = l;
    }
  }
  const perimeter = 2 * (width + height);
  return bestCount > perimeter * 0.5 ? best : -1;
}

function traceMask(mask, width, height) {
  const W = width + 1;
  const out = new Uint8Array(W * (height + 1));
  let edges = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!mask[p]) continue;
      if (y === 0 || !mask[p - width]) { out[y * W + x] |= 1; edges++; }
      if (x === width - 1 || !mask[p + 1]) { out[y * W + x + 1] |= 2; edges++; }
      if (y === height - 1 || !mask[p + width]) { out[(y + 1) * W + x + 1] |= 4; edges++; }
      if (x === 0 || !mask[p - 1]) { out[(y + 1) * W + x] |= 8; edges++; }
    }
  }
  const loops = [];
  if (!edges) return loops;
  for (let v0 = 0; v0 < out.length; v0++) {
    while (out[v0]) {
      let dir = 0;
      while (!(out[v0] & (1 << dir))) dir++;
      const xs = [];
      const ys = [];
      let v = v0;
      for (;;) {
        out[v] &= ~(1 << dir);
        xs.push(v % W);
        ys.push((v - (v % W)) / W);
        v += DX[dir] + DY[dir] * W;
        if (v === v0) break;
        const bits = out[v];
        const right = (dir + 1) & 3;
        const left = (dir + 3) & 3;
        if (bits & (1 << right)) dir = right;
        else if (bits & (1 << dir)) dir = dir;
        else if (bits & (1 << left)) dir = left;
        else break;
      }
      if (xs.length >= 4) loops.push({ xs, ys });
    }
  }
  return loops;
}

function loopArea(xs, ys) {
  let a = 0;
  for (let i = 0, n = xs.length; i < n; i++) {
    const j = (i + 1) % n;
    a += xs[i] * ys[j] - xs[j] * ys[i];
  }
  return Math.abs(a) / 2;
}

function smoothNodes({ xs, ys }) {
  const n = xs.length;
  const pts = [];
  const corner = [];
  const dir = (i) => {
    const a = (i + n) % n;
    const b = (a + 1) % n;
    return (xs[b] - xs[a]) * 3 + (ys[b] - ys[a]);
  };
  for (let i = 0; i < n; i++) {
    const before = dir(i - 1);
    const after = dir(i);
    if (before !== after && dir(i - 2) === before && dir(i + 1) === after) {
      pts.push([xs[i], ys[i]]);
      corner.push(true);
    }
    const j = (i + 1) % n;
    pts.push([(xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2]);
    corner.push(false);
  }
  return { pts, corner };
}

function relaxNodes(pts, corner, passes) {
  const n = pts.length;
  if (n < 6 || passes <= 0) return pts;
  let cur = pts;
  for (let k = 0; k < passes; k++) {
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
      if (corner[i]) {
        next[i] = cur[i];
        continue;
      }
      const a = cur[(i - 2 + n) % n];
      const b = cur[(i - 1 + n) % n];
      const c = cur[i];
      const d = cur[(i + 1) % n];
      const e = cur[(i + 2) % n];
      next[i] = [
        (a[0] + 4 * b[0] + 6 * c[0] + 4 * d[0] + e[0]) / 16,
        (a[1] + 4 * b[1] + 6 * c[1] + 4 * d[1] + e[1]) / 16,
      ];
    }
    cur = next;
  }
  return cur;
}

function perpDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  if (!len) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len;
  const cx = a[0] + t * dx;
  const cy = a[1] + t * dy;
  return Math.hypot(p[0] - cx, p[1] - cy);
}

function simplifyRange(pts, first, last, tol, keep) {
  const stack = [[first, last]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = perpDistance(pts[i], pts[a], pts[b]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tol) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
}

function simplifyLoop(pts, corner, tol) {
  const n = pts.length;
  if (n < 4) return { pts, corner };
  const keep = new Uint8Array(n);
  const anchors = [];
  for (let i = 0; i < n; i++) if (corner[i]) anchors.push(i);
  if (anchors.length < 2) {
    let far = 0;
    let farD = -1;
    for (let i = 1; i < n; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    anchors.length = 0;
    anchors.push(0, far);
  }
  for (const a of anchors) keep[a] = 1;
  const ext = pts.concat(pts);
  const extKeep = new Uint8Array(n * 2);
  for (let k = 0; k < anchors.length; k++) {
    const a = anchors[k];
    const b = k + 1 < anchors.length ? anchors[k + 1] : anchors[0] + n;
    simplifyRange(ext, a, b, tol, extKeep);
  }
  for (let i = 0; i < n * 2; i++) if (extKeep[i]) keep[i % n] = 1;
  const outPts = [];
  const outCorner = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      outPts.push(pts[i]);
      outCorner.push(corner[i]);
    }
  }
  return { pts: outPts, corner: outCorner };
}

function fmt(v) {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
}

function loopPath(pts, corner, scale, tension, cornerCos) {
  const n = pts.length;
  if (n < 3) return "";
  const P = pts.map(([x, y]) => [x * scale, y * scale]);
  const sharp = new Array(n);
  for (let i = 0; i < n; i++) {
    if (corner[i] || tension <= 0) {
      sharp[i] = true;
      continue;
    }
    const a = P[(i - 1 + n) % n];
    const b = P[i];
    const c = P[(i + 1) % n];
    const v1x = b[0] - a[0];
    const v1y = b[1] - a[1];
    const v2x = c[0] - b[0];
    const v2y = c[1] - b[1];
    const l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    sharp[i] = l === 0 ? true : (v1x * v2x + v1y * v2y) / l < cornerCos;
  }
  let d = `M${fmt(P[0][0])} ${fmt(P[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p1 = P[i];
    const p2 = P[(i + 1) % n];
    if (sharp[i] && sharp[(i + 1) % n]) {
      d += `L${fmt(p2[0])} ${fmt(p2[1])}`;
      continue;
    }
    const p0 = sharp[i] ? p1 : P[(i - 1 + n) % n];
    const p3 = sharp[(i + 1) % n] ? p2 : P[(i + 2) % n];
    const k = tension / 6;
    const c1x = p1[0] + (p2[0] - p0[0]) * k;
    const c1y = p1[1] + (p2[1] - p0[1]) * k;
    const c2x = p2[0] - (p3[0] - p1[0]) * k;
    const c2y = p2[1] - (p3[1] - p1[1]) * k;
    d += `C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return d + "Z";
}

function hex(c) {
  return "#" + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
}

function escapeXml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function solve3(m, v) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-9) return null;
  const inv = [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
  return [
    inv[0] * v[0] + inv[1] * v[1] + inv[2] * v[2],
    inv[3] * v[0] + inv[4] * v[1] + inv[5] * v[2],
    inv[6] * v[0] + inv[7] * v[1] + inv[8] * v[2],
  ];
}

function regionStats(data, labels, width, height, count) {
  const st = Array.from({ length: count }, () => ({
    n: 0, sx: 0, sy: 0, sxx: 0, sxy: 0, syy: 0,
    c: [0, 0, 0, 0], cx: [0, 0, 0, 0], cy: [0, 0, 0, 0],
  }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const l = labels[p];
      if (l >= count) continue;
      const s = st[l];
      const u = x / width;
      const v = y / height;
      s.n++;
      s.sx += u;
      s.sy += v;
      s.sxx += u * u;
      s.sxy += u * v;
      s.syy += v * v;
      for (let k = 0; k < 4; k++) {
        const val = data[p * 4 + k];
        s.c[k] += val;
        s.cx[k] += val * u;
        s.cy[k] += val * v;
      }
    }
  }
  return st;
}

function fitRegion(s, width, height) {
  const mean = s.c.map((v) => v / s.n);
  const fill = { mean, opacity: mean[3] / 255, gradient: null };
  if (s.n < 64) return fill;
  const m = [s.n, s.sx, s.sy, s.sx, s.sxx, s.sxy, s.sy, s.sxy, s.syy];
  const coef = [];
  for (let k = 0; k < 3; k++) {
    const sol = solve3(m, [s.c[k], s.cx[k], s.cy[k]]);
    if (!sol) return fill;
    coef.push(sol);
  }
  const gx = (0.2126 * coef[0][1] + 0.7152 * coef[1][1] + 0.0722 * coef[2][1]) / width;
  const gy = (0.2126 * coef[0][2] + 0.7152 * coef[1][2] + 0.0722 * coef[2][2]) / height;
  const glen = Math.hypot(gx, gy);
  if (glen < 1e-6) return fill;
  fill.dir = [gx / glen, gy / glen];
  fill.coef = coef;
  fill.centroid = [s.sx / s.n, s.sy / s.n];
  return fill;
}

function projectRange(labels, width, height, fills, count) {
  const lo = new Float64Array(count).fill(Infinity);
  const hi = new Float64Array(count).fill(-Infinity);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const l = labels[y * width + x];
      if (l >= count || !fills[l].dir) continue;
      const t = (x + 0.5) * fills[l].dir[0] + (y + 0.5) * fills[l].dir[1];
      if (t < lo[l]) lo[l] = t;
      if (t > hi[l]) hi[l] = t;
    }
  }
  return { lo, hi };
}

function colorAt(fill, px, py, width, height) {
  const u = px / width;
  const v = py / height;
  return fill.coef.map(([a, b, c]) => clamp(a + b * u + c * v, 0, 255));
}

export function traceImage(image, options = {}) {
  const opts = { ...TRACE_DEFAULTS, ...options };
  const { width, height, data } = image;
  const scale = image.scale ?? 1;
  const outW = Math.round(image.originalWidth ?? width * scale);
  const outH = Math.round(image.originalHeight ?? height * scale);
  const size = width * height;
  const visible = new Uint8Array(size);
  let count = 0;
  for (let i = 0; i < size; i++) {
    if (data[i * 4 + 3] >= ALPHA_MIN) {
      visible[i] = 1;
      count++;
    }
  }
  const k = clamp(Math.round(opts.colors), 2, 64);
  const centers = quantize(data, visible, count, k);
  const transparent = centers.length;
  const labels = assignLabels(data, visible, centers, transparent);
  const minArea = Math.round(clamp(opts.noise, 0, 400) * (width * height) / (1024 * 1024)) + (opts.noise > 0 ? 1 : 0);
  despeckle(labels, width, height, minArea, centers.length + 1);
  if (opts.background === "transparent") {
    const bg = borderLabel(labels, width, height, transparent);
    if (bg >= 0) for (let i = 0; i < size; i++) if (labels[i] === bg) labels[i] = transparent;
  }

  const stats = regionStats(data, labels, width, height, centers.length);
  const fills = stats.map((s) => (s.n ? fitRegion(s, width, height) : null));
  const useGradients = opts.gradients !== "off";
  const range = useGradients ? projectRange(labels, width, height, fills, centers.length) : null;

  const order = fills.map((_, i) => i).filter((i) => fills[i]).sort((a, b) => stats[b].n - stats[a].n);
  const rank = new Int16Array(centers.length + 1).fill(-1);
  order.forEach((label, r) => { rank[label] = r; });
  const translucent = new Uint8Array(centers.length + 1);
  for (const l of order) translucent[l] = fills[l].opacity < 0.94 ? 1 : 0;

  const detail = clamp(opts.detail, 0, 100);
  const tol = 3 - (detail / 100) * 2.75;
  const smooth = clamp(opts.smooth, 0, 100) / 100;
  const cornerCos = Math.cos(((25 + smooth * 70) * Math.PI) / 180);
  const minLoopArea = Math.max(1, minArea / 2);
  const relaxPasses = Math.round(smooth * 3);

  const layers = [];
  const defs = [];
  const mask = new Uint8Array(size);
  for (let r = 0; r < order.length; r++) {
    const label = order[r];
    const own = translucent[label];
    for (let i = 0; i < size; i++) {
      const l = labels[i];
      mask[i] = l === label || (!own && rank[l] > r && !translucent[l]) ? 1 : 0;
    }
    const loops = traceMask(mask, width, height);
    let d = "";
    for (const loop of loops) {
      if (loopArea(loop.xs, loop.ys) < minLoopArea) continue;
      const nodes = smoothNodes(loop);
      const relaxed = relaxNodes(nodes.pts, nodes.corner, relaxPasses);
      const simple = simplifyLoop(relaxed, nodes.corner, tol);
      d += loopPath(simple.pts, simple.corner, scale, smooth, cornerCos);
    }
    if (!d) continue;
    const fill = fills[label];
    let paint = hex(fill.mean.slice(0, 3));
    if (useGradients && fill.dir && range.hi[label] > range.lo[label]) {
      const [dx, dy] = fill.dir;
      const [cx, cy] = [fill.centroid[0] * width, fill.centroid[1] * height];
      const tc = cx * dx + cy * dy;
      const p1 = [cx + (range.lo[label] - tc) * dx, cy + (range.lo[label] - tc) * dy];
      const p2 = [cx + (range.hi[label] - tc) * dx, cy + (range.hi[label] - tc) * dy];
      const c1 = colorAt(fill, p1[0], p1[1], width, height);
      const c2 = colorAt(fill, p2[0], p2[1], width, height);
      const delta = Math.abs(c1[0] - c2[0]) + Math.abs(c1[1] - c2[1]) + Math.abs(c1[2] - c2[2]);
      if (delta >= GRADIENT_MIN_DELTA) {
        const id = `g${defs.length + 1}`;
        defs.push(`\n    <linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(p1[0] * scale)}" y1="${fmt(p1[1] * scale)}" x2="${fmt(p2[0] * scale)}" y2="${fmt(p2[1] * scale)}"><stop offset="0" stop-color="${hex(c1)}"/><stop offset="1" stop-color="${hex(c2)}"/></linearGradient>`);
        paint = `url(#${id})`;
      }
    }
    const opacity = fill.opacity < 0.94 ? ` fill-opacity="${fmt(fill.opacity)}"` : "";
    layers.push({ color: hex(fill.mean.slice(0, 3)), markup: `\n  <path fill="${paint}"${opacity} fill-rule="evenodd" d="${d}"/>` });
  }

  const title = opts.title ? `\n  <title>${escapeXml(opts.title)}</title>` : "";
  const defsMarkup = defs.length ? `\n  <defs>${defs.join("")}\n  </defs>` : "";
  const body = layers.map((l) => l.markup).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${outW} ${outH}" width="${outW}" height="${outH}">${title}${defsMarkup}${body}\n</svg>\n`;
  return { svg, colors: layers.map((l) => l.color), paths: layers.length, gradients: defs.length, width: outW, height: outH };
}
