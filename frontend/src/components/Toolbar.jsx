import { useState } from "react";
import { RiSparkling2Line } from "react-icons/ri";
import {
  FiAlignLeft, FiCopy, FiFilePlus, FiFolder, FiInfo, FiMonitor, FiMoon, FiSave, FiSettings, FiSidebar, FiSun, FiZap,
} from "react-icons/fi";
import { TABS } from "./OutputPanel.jsx";
import { ColorPicker } from "./ColorPicker.jsx";
import { optimize } from "../lib/svg/optimize.js";
import { prettify } from "../lib/svg/prettify.js";
import { getSvgDimensions } from "../lib/svg/toPng.js";
import { getThemePreference, setThemePreference, syncThemeWithNexAppearance } from "../lib/theme.js";
import "../styles/Toolbar.css";

const THEME_CYCLE = { system: "dark", dark: "light", light: "system" };
const THEME_ICON  = { system: FiMonitor, dark: FiMoon, light: FiSun };
const THEME_LABEL = { system: "System theme", dark: "Dark theme", light: "Light theme" };

function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return "";
  return (bytes / 1024).toFixed(1) + " KB";
}

export function Toolbar({
  fileName,
  dirty,
  libraryOpen,
  libraryWidth = 0,
  aiWidth = 0,
  aiOpen = false,
  onToggleAi,
  splitPct = 50,
  svgCode,
  optimizeStats,
  colorAtCursor,
  showOptimize = true,
  showPrettify = true,
  showColorPicker = true,
  activeTab,
  visibleTabs,
  onToggleLibrary,
  onNew,
  onImport,
  onSave,
  onSaveAs,
  onSvgChange,
  onTabChange,
  onAboutOpen,
  onSettingsOpen,
  onPickerOpen,
  onPickerClose,
  onColorChange,
}) {
  const [themePref, setThemePref] = useState(() => getThemePreference());
  const dims = getSvgDimensions(svgCode);
  const dimLabel = dims.width && dims.height ? `${dims.width}×${dims.height}px` : "";
  const filteredTabs = visibleTabs ? TABS.filter((t) => visibleTabs.includes(t.id)) : TABS;

  async function handleThemeCycle() {
    const next = THEME_CYCLE[themePref] ?? "system";
    setThemePref(next);
    if (next === "system") {
      await syncThemeWithNexAppearance("system");
    } else {
      setThemePreference(next);
    }
  }

  function handleOptimize() {
    onSvgChange(optimize(svgCode).result);
  }

  function handlePrettify() {
    onSvgChange(prettify(svgCode));
  }

  const ThemeIcon = THEME_ICON[themePref] ?? FiMonitor;
  const showSvgTools = showOptimize || showPrettify || showColorPicker;

  return (
    <div className="toolbar" style={{ "--app-split-pct": splitPct, "--lib-w": `${libraryWidth}px`, "--ai-w": `${aiWidth}px` }}>
      <div className="toolbar-left">
        <button
          className={`toolbar-btn toolbar-btn--icon${libraryOpen ? " toolbar-btn--active" : ""}`}
          onClick={onToggleLibrary}
          title={libraryOpen ? "Hide library" : "Show library"}
          type="button"
          aria-pressed={libraryOpen}
        >
          <FiSidebar size={14} />
        </button>

        <div className="toolbar-sep" aria-hidden="true" />

        <button className="toolbar-btn toolbar-btn--icon" onClick={onNew} title="New SVG" type="button">
          <FiFilePlus size={14} />
          <span>New</span>
        </button>

        <button className="toolbar-btn toolbar-btn--icon" onClick={onImport} title="Import an SVG, or convert a PNG / JPG / WebP image to SVG" type="button">
          <FiFolder size={14} />
          <span>Import</span>
        </button>

        <button
          className={`toolbar-btn toolbar-btn--icon toolbar-btn--save${dirty ? " toolbar-btn--dirty" : ""}`}
          onClick={onSave}
          title="Save to library"
          type="button"
        >
          <FiSave size={14} />
          <span>Save</span>
        </button>

        <button className="toolbar-btn toolbar-btn--icon" onClick={onSaveAs} title="Save as a new library file" type="button">
          <FiCopy size={14} />
          <span>Save as</span>
        </button>

        <span className="toolbar-name" title={fileName ? `${fileName}.svg` : "Not saved yet"}>
          {fileName ?? "Untitled"}
          {dirty && <span className="toolbar-name__dot" aria-label="Unsaved changes" />}
        </span>

        {dimLabel && <span className="toolbar-dim">{dimLabel}</span>}

        {showSvgTools && <div className="toolbar-sep" aria-hidden="true" />}

        {showOptimize && (
          optimizeStats && optimizeStats.originalBytes > 0 ? (
            <button className="toolbar-optimize" onClick={handleOptimize} title="Optimize SVG" type="button">
              <FiZap size={13} />
              <span>
                Optimize{" "}
                <span className="toolbar-optimize__bytes">
                  {fmtSize(optimizeStats.originalBytes)} → {fmtSize(optimizeStats.optimizedBytes)}
                </span>
                {optimizeStats.savings > 0 && (
                  <span className="toolbar-optimize__pct"> -{optimizeStats.savings}%</span>
                )}
              </span>
            </button>
          ) : (
            <button className="toolbar-btn" onClick={handleOptimize} title="Optimize SVG" type="button">
              <FiZap size={14} />
              <span>Optimize</span>
            </button>
          )
        )}

        {showPrettify && (
          <button className="toolbar-btn toolbar-btn--prettify" onClick={handlePrettify} title="Prettify SVG" type="button">
            <FiAlignLeft size={14} />
            <span>Prettify</span>
          </button>
        )}

        {showColorPicker && (
          <ColorPicker
            color={colorAtCursor?.value ?? null}
            onOpen={onPickerOpen}
            onChange={onColorChange}
            onClose={onPickerClose}
          />
        )}
      </div>

      <div className="toolbar-tabs" role="tablist" aria-label="Output format">
        {filteredTabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`toolbar-tab${activeTab === tab.id ? " toolbar-tab--active" : ""}`}
            onClick={() => onTabChange(tab.id)}
            type="button"
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="toolbar-right">
        <button
          className={`toolbar-btn toolbar-btn--icon${aiOpen ? " toolbar-btn--active" : ""}`}
          onClick={onToggleAi}
          title={aiOpen ? "Hide the AI assistant" : "AI assistant (Claude Code / Codex)"}
          type="button"
          aria-pressed={aiOpen}
        >
          <RiSparkling2Line size={15} />
        </button>
        <button className="toolbar-btn toolbar-btn--icon" onClick={handleThemeCycle} title={THEME_LABEL[themePref]} type="button">
          <ThemeIcon size={15} />
        </button>
        <button className="toolbar-btn toolbar-btn--icon" onClick={onAboutOpen} title="About SVG Designer Studio" type="button">
          <FiInfo size={15} />
        </button>
        <button className="toolbar-btn toolbar-btn--icon" onClick={onSettingsOpen} title="Settings" type="button">
          <FiSettings size={15} />
        </button>
      </div>
    </div>
  );
}
