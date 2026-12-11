import { useEffect, useMemo, useRef, useState } from "react";
import { FiAlertTriangle, FiImage, FiRotateCcw, FiX } from "react-icons/fi";
import { RiSparkling2Line } from "react-icons/ri";
import { loadImage, rasterize, trace, TRACE_DEFAULTS } from "../lib/trace/index.js";
import "../styles/Library.css";
import "../styles/Trace.css";

const RESOLUTIONS = [512, 1024, 2048];
const BACKGROUNDS = [["keep", "Keep"], ["transparent", "Remove"]];
const GRADIENTS = [["on", "On"], ["off", "Off"]];

function Slider({ label, hint, value, min, max, onChange, format = (v) => v }) {
  return (
    <label className="trace-field">
      <span className="trace-field__top">
        <span className="trace-field__label">{label}</span>
        <span className="trace-field__value">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="trace-field__hint">{hint}</span>}
    </label>
  );
}

function Segmented({ label, items, value, onChange }) {
  return (
    <div className="trace-field">
      <span className="trace-field__top">
        <span className="trace-field__label">{label}</span>
      </span>
      <div className="trace-seg" role="radiogroup" aria-label={label}>
        {items.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            className={`trace-seg__item${value === v ? " trace-seg__item--active" : ""}`}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function baseTitle(name) {
  return String(name ?? "").replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "") || "Traced image";
}

export function TraceDialog({ source, aiAvailable = false, onCancel, onApply, onRefine }) {
  const [loaded, setLoaded] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [options, setOptions] = useState(TRACE_DEFAULTS);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const jobRef = useRef(0);
  const rasterRef = useRef({ key: "", image: null });
  const title = baseTitle(source?.name);

  useEffect(() => {
    let cancelled = false;
    let preview = "";
    loadImage(source.blob)
      .then((img) => {
        preview = img.preview;
        if (cancelled) URL.revokeObjectURL(preview);
        else setLoaded(img);
      })
      .catch(() => { if (!cancelled) setLoadError("This image could not be read."); });
    return () => {
      cancelled = true;
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [source]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  useEffect(() => {
    if (!loaded) return;
    const job = ++jobRef.current;
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const key = String(options.resolution);
        if (rasterRef.current.key !== key) rasterRef.current = { key, image: rasterize(loaded, options.resolution) };
        const out = await trace(rasterRef.current.image, { ...options, title });
        if (job !== jobRef.current) return;
        setResult(out);
        setError("");
      } catch {
        if (job === jobRef.current) setError("Conversion failed for this image.");
      } finally {
        if (job === jobRef.current) setBusy(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [loaded, options]);

  const resultUrl = useMemo(() => {
    if (!result?.svg) return "";
    return URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }));
  }, [result]);

  useEffect(() => () => { if (resultUrl) URL.revokeObjectURL(resultUrl); }, [resultUrl]);

  function set(patch) {
    setOptions((prev) => ({ ...prev, ...patch }));
  }

  const kb = result ? (new Blob([result.svg]).size / 1024).toFixed(1) : "";
  const canApply = Boolean(result?.svg) && !busy;

  return (
    <div className="dlg-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="dlg-card trace-card" role="dialog" aria-label="Convert image to SVG">
        <div className="dlg-card__header">
          <span className="dlg-card__title trace-card__title">
            <FiImage size={14} />
            Convert image to SVG
            <span className="trace-card__file" title={source?.name}>{source?.name}</span>
          </span>
          <button className="dlg-card__close" type="button" onClick={onCancel} aria-label="Close">
            <FiX size={14} />
          </button>
        </div>

        <div className="dlg-card__body trace-card__body">
          <div className="trace-previews">
            <figure className="trace-pane">
              <figcaption>Original{loaded ? ` · ${loaded.width}×${loaded.height}` : ""}</figcaption>
              <div className="trace-pane__stage">
                {loaded && <img src={loaded.preview} alt="Original image" />}
                {!loaded && !loadError && <span className="trace-pane__hint">Loading…</span>}
                {loadError && <span className="trace-pane__hint trace-pane__hint--err"><FiAlertTriangle size={13} /> {loadError}</span>}
              </div>
            </figure>
            <figure className="trace-pane">
              <figcaption>SVG{result ? ` · ${result.width}×${result.height}` : ""}</figcaption>
              <div className="trace-pane__stage">
                {resultUrl && <img src={resultUrl} alt="Traced SVG preview" />}
                {busy && loaded && <span className="trace-pane__busy"><span className="trace-spinner" aria-hidden="true" /> Tracing…</span>}
                {error && <span className="trace-pane__hint trace-pane__hint--err"><FiAlertTriangle size={13} /> {error}</span>}
              </div>
            </figure>
          </div>

          <div className="trace-controls">
            <Slider label="Colors" hint="Size of the palette — raise it for photos and glossy art" value={options.colors} min={2} max={64} onChange={(v) => set({ colors: v })} />
            <Slider label="Detail" hint="Higher keeps more corners and nodes" value={options.detail} min={0} max={100} onChange={(v) => set({ detail: v })} format={(v) => `${v}%`} />
            <Slider label="Smoothness" hint="0 = straight segments, 100 = soft curves" value={options.smooth} min={0} max={100} onChange={(v) => set({ smooth: v })} format={(v) => `${v}%`} />
            <Slider label="Noise filter" hint="Drops specks smaller than this" value={options.noise} min={0} max={100} onChange={(v) => set({ noise: v })} format={(v) => (v ? `${v} px` : "off")} />
            <Segmented label="Gradients" items={GRADIENTS} value={options.gradients} onChange={(v) => set({ gradients: v })} />
            <Segmented label="Background" items={BACKGROUNDS} value={options.background} onChange={(v) => set({ background: v })} />
            <Segmented label="Resolution" items={RESOLUTIONS.map((r) => [r, `${r}`])} value={options.resolution} onChange={(v) => set({ resolution: v })} />
          </div>

          <div className="trace-stats">
            {result ? (
              <>
                <span className="trace-palette" aria-label="Palette">
                  {result.colors.map((c) => <span key={c} className="trace-palette__swatch" style={{ background: c }} title={c} />)}
                </span>
                <span>{result.colors.length} colors · {result.paths} paths · {result.gradients} gradients · {kb} KB · pure vector</span>
              </>
            ) : (
              <span>&nbsp;</span>
            )}
            <button className="trace-reset" type="button" onClick={() => setOptions(TRACE_DEFAULTS)} title="Restore the default settings">
              <FiRotateCcw size={12} /> Defaults
            </button>
          </div>
        </div>

        <div className="dlg-card__footer">
          <button className="dlg-btn dlg-btn--ghost" type="button" onClick={onCancel}>Cancel</button>
          {onRefine && (
            <button
              className="dlg-btn dlg-btn--ghost trace-ai-btn"
              type="button"
              disabled={!canApply || !aiAvailable}
              onClick={() => onRefine(result.svg, title, { width: result.width, height: result.height })}
              title={aiAvailable ? "Save the traced SVG to the library, then ask the AI assistant to rebuild it from the original image" : "Install Claude Code or Codex to refine the result with AI"}
            >
              <RiSparkling2Line size={13} />
              Refine with AI
            </button>
          )}
          <button className="dlg-btn dlg-btn--primary" type="button" disabled={!canApply} onClick={() => onApply(result.svg, title)}>
            Open in editor
          </button>
        </div>
      </div>
    </div>
  );
}
