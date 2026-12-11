import { useEffect, useState } from "react";
import { IoSettings } from "react-icons/io5";
import { FiMonitor, FiSun, FiMoon, FiInfo, FiArchive, FiUpload, FiTrash2, FiFolder } from "react-icons/fi";
import packageJson from "../../package.json";
import * as nex from "../lib/nex.js";
import { prefs } from "../lib/nex.js";
import { getThemePreference, syncThemeWithNexAppearance, setThemePreference } from "../lib/theme.js";
import { library } from "../lib/library.js";
import { DEFAULT_UI } from "../lib/uiSettings.js";
import { UpdaterPanel } from "../components/UpdaterPanel.jsx";
import "../styles/Settings.css";

const ALL_TABS = [
  { id: "preview",     label: "Preview" },
  { id: "react",       label: "React" },
  { id: "reactnative", label: "React Native" },
  { id: "png",         label: "PNG" },
  { id: "datauri",     label: "Data URI" },
];

const PREFS_LOCATION = {
  title: "Preferences file location",
  current: "Current path",
  path: "Absolute path",
  save: "Save",
  restore: "Restore default",
  loading: "Loading…",
  unavailable: "Unavailable",
  error: "The path is invalid or not writable",
};

const UPDATER_LABELS = {
  title: "Updates",
  current: "Current version",
  status: "Status",
  source: "Source",
  repository: "Repository",
  lastCheck: "Last check",
  states: {
    idle: "Up to date or not checked yet",
    checking: "Checking…",
    available: "Update available",
    downloading: "Downloading…",
    downloaded: "Ready to install",
    installing: "Installing…",
    error: "Error",
  },
  notConfigured: "Updates not configured",
  unavailable: "Updates are available only in the native app.",
  mandatory: "Mandatory",
  rolledBack: "Previously rolled back",
  updatedOk: "Update completed: version",
  rolledBackResult: "Update rolled back, previous version restored",
  check: "Check for updates",
  download: "Download",
  install: "Install and restart",
  autoCheck: "Automatic check",
  autoDownload: "Automatic download",
};

function fmtDate(str) {
  const IT = {
    gennaio: "January", febbraio: "February", marzo: "March", aprile: "April",
    maggio: "May", giugno: "June", luglio: "July", agosto: "August",
    settembre: "September", ottobre: "October", novembre: "November", dicembre: "December",
  };
  if (!str) return str;
  return str.replace(/[a-zA-ZÀ-ú]+/g, (w) => IT[w.toLowerCase()] ?? w);
}

function Toggle({ checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`sn-toggle${checked ? " sn-toggle--on" : ""}`}
      onClick={() => onChange(!checked)}
    />
  );
}

function SettingRow({ label, hint, compact, children }) {
  return (
    <div className={`sn-setting${compact || !hint ? " sn-setting--compact" : ""}`}>
      <div className="sn-setting__text">
        <span className="sn-setting__label">{label}</span>
        {hint && <span className="sn-setting__hint">{hint}</span>}
      </div>
      <div className="sn-setting__control">{children}</div>
    </div>
  );
}

function Group({ title, children }) {
  return (
    <section className="sn-group">
      <h2 className="sn-group__title">{title}</h2>
      <div className="sn-group__box">{children}</div>
    </section>
  );
}

function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <SettingRow label={label} hint={hint}>
      <Toggle checked={checked} onChange={onChange} />
    </SettingRow>
  );
}

export default function Settings({ onOpenAbout, uiSettings = DEFAULT_UI, onUiSettings }) {
  const [themePref, setThemePref] = useState(() => getThemePreference());
  const [toast,     setToast]     = useState(null);
  const [appInfo,   setAppInfo]   = useState(null);
  const [prefsLocation, setPrefsLocation] = useState(undefined);
  const [prefsPath,     setPrefsPath]     = useState("");
  const [prefsError,    setPrefsError]    = useState("");
  const [prefsSaving,   setPrefsSaving]   = useState(false);
  const [libraryPath,   setLibraryPath]   = useState(undefined);

  useEffect(() => {
    nex.app.info().then(setAppInfo).catch(() => {});
    library.location().then(location => setLibraryPath(location.path)).catch(() => setLibraryPath(null));
    prefs.location().then(location => {
      setPrefsLocation(location);
      setPrefsPath(location.path);
    }).catch(() => setPrefsLocation(null));
  }, []);

  const version = appInfo?.version ?? packageJson.version;
  const build   = appInfo?.build ?? packageJson.build;
  const updated = fmtDate(appInfo?.updated ?? packageJson.updated);

  function showToast(type, msg) {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  }

  async function handleThemeChange(preference) {
    setThemePref(preference);
    setThemePreference(preference);
    if (preference === "system") await syncThemeWithNexAppearance("system");
  }

  function handleTabToggle(tabId, checked) {
    const next = checked
      ? [...uiSettings.visibleTabs, tabId]
      : uiSettings.visibleTabs.filter(t => t !== tabId);
    if (next.length === 0) return;
    onUiSettings?.({ visibleTabs: next });
  }

  async function changePrefsLocation(path) {
    setPrefsSaving(true);
    setPrefsError("");
    try {
      const location = await prefs.setLocation(path);
      setPrefsLocation(location);
      setPrefsPath(location.path);
    } catch {
      setPrefsError(PREFS_LOCATION.error);
    } finally {
      setPrefsSaving(false);
    }
  }

  function savePrefsLocation(event) {
    event.preventDefault();
    changePrefsLocation(prefsPath.trim());
  }

  function restorePrefsLocation() {
    changePrefsLocation("");
  }

  function openLibraryFolder() {
    if (libraryPath) nex.shell.openPath(libraryPath).catch(() => {});
  }

  async function handleExport() {
    try {
      const backup = {
        version: 1,
        app: "svg-designer",
        exported: new Date().toISOString(),
        uiSettings,
      };
      const result = await nex.dialog.save({
        defaultFilename: "svg-designer-settings.json",
        filters: [{ name: "JSON backup", patterns: ["*.json"] }],
      });
      const path = result?.paths?.[0] ?? result?.path;
      if (!path || result?.canceled) return;
      await nex.fs.write(path, JSON.stringify(backup, null, 2), "utf8");
      showToast("ok", "Settings exported successfully");
    } catch {
      showToast("err", "Export failed");
    }
  }

  async function handleImport() {
    try {
      const result = await nex.dialog.open({
        title: "Import settings",
        filters: [{ name: "JSON backup", patterns: ["*.json"] }],
      });
      const path = result?.paths?.[0] ?? result?.path;
      if (!path || result?.canceled) return;

      const { data } = await nex.fs.read(path, "utf8");
      const parsed = JSON.parse(data);
      const imported = parsed?.uiSettings;
      if (!imported || typeof imported !== "object") throw new Error("invalid backup");

      const merged = { ...DEFAULT_UI, ...imported };
      if (!Array.isArray(merged.visibleTabs) || merged.visibleTabs.length === 0) {
        merged.visibleTabs = DEFAULT_UI.visibleTabs;
      }
      onUiSettings?.(merged);
      showToast("ok", "Settings imported successfully");
    } catch {
      showToast("err", "Import failed");
    }
  }

  function handleClearData() {
    onUiSettings?.({ ...DEFAULT_UI });
    showToast("ok", "Settings reset to defaults");
  }

  const appRows = [
    ["Version", version],
    ["Build", build],
    ["Last update", updated],
  ];

  return (
    <div className="sn settings">
      <div className="sn-header">
        <span className="sn-header__tile"><IoSettings size={22} /></span>
        <div className="sn-header__text">
          <h1 className="sn-header__title">Settings</h1>
          <span className="sn-header__sub">SVG Designer Studio · {version} · {build}</span>
        </div>
      </div>

      <div className="sn-body">
      <div className="sn-grid">
        <div className="sn-col">
          <Group title="Appearance">
            <SettingRow label="Theme" hint="System follows the operating system">
              <div className="sn-seg" role="radiogroup" aria-label="Theme">
                {[
                  ["system", "System", FiMonitor],
                  ["light",  "Light",  FiSun],
                  ["dark",   "Dark",   FiMoon],
                ].map(([value, label, Icon]) => (
                  <button
                    key={value}
                    className={`sn-seg__item${themePref === value ? " sn-seg__item--active" : ""}`}
                    type="button"
                    role="radio"
                    aria-checked={themePref === value}
                    onClick={() => handleThemeChange(value)}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </SettingRow>
          </Group>

          <Group title="Workspace">
            <ToggleRow
              label="SVG library panel"
              hint="Show the folder tree beside the editor"
              checked={uiSettings.showLibrary}
              onChange={v => onUiSettings?.({ showLibrary: v })}
            />
          </Group>

          <Group title="Toolbar">
            <ToggleRow
              label="Optimize"
              hint="Size saving and one-click optimization"
              checked={uiSettings.showOptimize}
              onChange={v => onUiSettings?.({ showOptimize: v })}
            />
            <ToggleRow
              label="Prettify"
              hint="Re-indent the SVG source"
              checked={uiSettings.showPrettify}
              onChange={v => onUiSettings?.({ showPrettify: v })}
            />
            <ToggleRow
              label="Color picker"
              hint="Edit the color under the cursor"
              checked={uiSettings.showColorPicker}
              onChange={v => onUiSettings?.({ showColorPicker: v })}
            />
          </Group>

          <Group title="Output tabs">
            {ALL_TABS.map(tab => (
              <ToggleRow
                key={tab.id}
                label={tab.label}
                checked={uiSettings.visibleTabs.includes(tab.id)}
                onChange={v => handleTabToggle(tab.id, v)}
              />
            ))}
          </Group>

          <Group title="Library folder">
            {libraryPath === undefined && <p className="sn-hint sn-hint--pad">{PREFS_LOCATION.loading}</p>}
            {libraryPath === null && <p className="sn-hint sn-hint--pad">{PREFS_LOCATION.unavailable}</p>}
            {libraryPath && (
              <>
                <div className="sn-setting sn-setting--stack">
                  <span className="sn-setting__label">Path</span>
                  <span className="sn-path">{libraryPath}</span>
                  <span className="sn-setting__hint">Each file is a Name.svg, grouped in up to three folder levels</span>
                </div>
                <div className="sn-setting sn-setting--actions">
                  <button className="sn-btn" onClick={openLibraryFolder} type="button">
                    <FiFolder size={14} />
                    <span>Open folder</span>
                  </button>
                </div>
              </>
            )}
          </Group>

          <Group title="Data">
            <div className="sn-setting sn-setting--actions">
              <button className="sn-btn" onClick={handleExport} type="button">
                <FiArchive size={14} />
                <span>Export settings</span>
              </button>
              <button className="sn-btn" onClick={handleImport} type="button">
                <FiUpload size={14} />
                <span>Import settings</span>
              </button>
              <button className="sn-btn sn-btn--danger" onClick={handleClearData} type="button">
                <FiTrash2 size={14} />
                <span>Reset to defaults</span>
              </button>
            </div>
            {toast && <div className={`sn-toast sn-toast--${toast.type}`}>{toast.msg}</div>}
          </Group>
        </div>

        <div className="sn-col">
          <Group title={PREFS_LOCATION.title}>
            {prefsLocation === undefined && <p className="sn-hint sn-hint--pad">{PREFS_LOCATION.loading}</p>}
            {prefsLocation === null && <p className="sn-hint sn-hint--pad">{PREFS_LOCATION.unavailable}</p>}
            {prefsLocation && (
              <div className="sn-setting sn-setting--stack">
                <span className="sn-setting__label">{PREFS_LOCATION.current}</span>
                <span className="sn-path">{prefsLocation.path}</span>
              </div>
            )}
            <form className="sn-location sn-setting sn-setting--form" onSubmit={savePrefsLocation}>
              <input
                className="sn-location__input"
                type="text"
                value={prefsPath}
                onChange={event => setPrefsPath(event.target.value)}
                placeholder={PREFS_LOCATION.path}
                aria-label={PREFS_LOCATION.path}
                disabled={prefsSaving}
              />
              <button className="sn-location__button" type="submit" disabled={prefsSaving}>
                {PREFS_LOCATION.save}
              </button>
              <button className="sn-location__restore" type="button" onClick={restorePrefsLocation} disabled={prefsSaving}>
                {PREFS_LOCATION.restore}
              </button>
              {prefsError && <span className="sn-location__error" role="alert">{prefsError}</span>}
            </form>
          </Group>

          <UpdaterPanel labels={UPDATER_LABELS} />

          <Group title="App info">
            {appRows.map(([label, value]) => (
              <SettingRow key={label} label={label} compact>
                <span className="sn-setting__value">{value}</span>
              </SettingRow>
            ))}
            {onOpenAbout && (
              <div className="sn-setting sn-setting--actions">
                <button className="sn-about-link" onClick={onOpenAbout} type="button">
                  <FiInfo size={13} />
                  View full About page
                </button>
              </div>
            )}
          </Group>
        </div>
      </div>
      </div>
    </div>
  );
}
