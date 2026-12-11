import { useEffect, useState } from "react";
import { FiArrowLeft, FiBox, FiFileText } from "react-icons/fi";
import packageJson from "../../package.json";
import SvgDesignerIcon from "../components/SvgDesignerIcon.jsx";
import licenseText from "../../../LICENSE?raw";
import nexLicenseText from "../../../nex-LICENSE?raw";
import NexLogo from "../components/NexLogo.jsx";
import { VltLogo } from "../components/VltLogo.jsx";
import * as nex from "../lib/nex.js";
import "../styles/About.css";
import "../styles/NexLogo.css";
import "../styles/VltLogo.css";
import "../styles/modal.css";

const IT_MONTHS = {
  gennaio: "January", febbraio: "February", marzo: "March", aprile: "April",
  maggio: "May", giugno: "June", luglio: "July", agosto: "August",
  settembre: "September", ottobre: "October", novembre: "November", dicembre: "December",
};

function fmtDate(str) {
  if (!str) return str;
  return str.replace(/[a-zA-ZÀ-ú]+/g, (w) => IT_MONTHS[w.toLowerCase()] ?? w);
}

const LEGAL = [
  "This software is released under a Proprietary Source-Available License. The source code may be read and studied, but may not be modified, redistributed, reverse-engineered, or used for commercial purposes without prior written permission.",
  "The bundled nex framework is subject to its own Proprietary Source-Available License. All rights reserved by Veronesi Lorenzo (vlT).",
  "All SVG processing (optimize, prettify, image-to-SVG conversion, React, React Native, PNG and Data URI export) is performed locally on your device, and the SVG library lives in the app's own folder. No data is sent to the author. The optional AI assistant passes your messages and images to the Claude Code or Codex tools installed on your computer, under their providers' own terms.",
  "The software is provided as-is, without warranty of any kind. The author is not liable for any data loss or damages arising from its use.",
]

function ViewCard({ icon: Icon, title, meta, onBack, children }) {
  return (
    <div className="about-view">
      <div className="emd-header">
        <button className="emd-close" onClick={onBack} type="button" aria-label="Back" title="Back">
          <FiArrowLeft size={14} />
        </button>
        <div className="emd-header__icon emd-header__icon--brand">
          <Icon size={20} />
        </div>
        <div className="emd-header__body">
          <div className="emd-header__name">{title}</div>
          <div className="emd-header__meta">{meta}</div>
        </div>
      </div>
      <div className="emd-body">{children}</div>
    </div>
  );
}

function LicenseView({ onBack }) {
  return (
    <ViewCard icon={FiFileText} title="License" meta="Source-Available License — SVG Designer Studio" onBack={onBack}>
      <pre className="about-license-pre">{licenseText}</pre>
    </ViewCard>
  );
}

function NexLicenseView({ onBack }) {
  return (
    <ViewCard icon={FiFileText} title="nex framework license" meta="Source-Available License — vlT" onBack={onBack}>
      <pre className="about-license-pre">{nexLicenseText}</pre>
    </ViewCard>
  );
}

function FrameworkView({ framework, stack, onBack, onOpenLicense }) {
  const frameworkLabel = framework ? `${framework.name}@${framework.version}` : "nex";
  const buildLabel = framework
    ? `${framework.build} · ${fmtDate(framework.updated)}`
    : "loading";
  const stackRows = [
    ["Go", stack?.go],
    ["webview", stack?.webview ?? stack?.webview_go],
    ["zenity", stack?.zenity],
  ].filter(([, v]) => v);

  return (
    <ViewCard icon={FiBox} title="Framework" meta={`${frameworkLabel} · ${buildLabel}`} onBack={onBack}>
      <div className="about-nex-brand">
        <NexLogo size="2.5rem" delay={0.25} />
      </div>
      <div className="about-nex-grid">
        <div><span>Version</span><strong>{framework?.version ?? "…"}</strong></div>
        <div><span>Build</span><strong>{framework?.build ?? "…"}</strong></div>
        <div><span>Updated</span><strong>{fmtDate(framework?.updated) ?? "…"}</strong></div>
      </div>
      {stackRows.length > 0 && (
        <div className="about-nex-stack">
          {stackRows.map(([label, value]) => (
            <div key={label}><span>{label}</span><code>{value}</code></div>
          ))}
        </div>
      )}
      <p className="about-nex-notice">
        nex is the exclusive intellectual property of vlT — Veronesi Lorenzo. All rights reserved.{" "}
        <button className="about-nex-notice-link" onClick={onOpenLicense} type="button">
          View license
        </button>
      </p>
    </ViewCard>
  );
}

export default function About() {
  const [view, setView] = useState("main");
  const [appInfo, setAppInfo] = useState(null);
  const [frameworkInfo, setFrameworkInfo] = useState(null);
  const [frameworkStack, setFrameworkStack] = useState({});

  useEffect(() => {
    nex.app.info().then(setAppInfo).catch(() => {});
    nex.framework.info().then(setFrameworkInfo).catch(() => {});
    nex.framework.stack().then(setFrameworkStack).catch(() => {});
  }, []);

  const info = [
    { label: "Version",       value: appInfo?.version ?? packageJson.version },
    { label: "Build",         value: appInfo?.build ?? packageJson.build },
    { label: "Last Update",   value: fmtDate(appInfo?.updated ?? packageJson.updated) },
    { label: "Initial Build", value: packageJson.ibuild },
    { label: "License",       value: "Source-Available", action: () => setView("license"),  Icon: FiFileText },
    { label: "Runtime",       value: frameworkInfo ? `nex ${frameworkInfo.version} · ${frameworkInfo.build}` : "nex", action: () => setView("framework"), Icon: FiBox },
  ];

  if (view !== "main") {
    return (
      <div className="about about--view" key={view}>
        {view === "license" && <LicenseView onBack={() => setView("main")} />}
        {view === "nexLicense" && <NexLicenseView onBack={() => setView("framework")} />}
        {view === "framework" && (
          <FrameworkView
            framework={frameworkInfo}
            stack={frameworkStack}
            onBack={() => setView("main")}
            onOpenLicense={() => setView("nexLicense")}
          />
        )}
      </div>
    );
  }

  return (
    <div className="about">
      <div className="about-hero">
        <div className="about-hero__icon">
          <SvgDesignerIcon size={null} />
        </div>
        <div className="about-hero__name">SVG Designer Studio</div>
        <div className="about-hero__desc">
          SVG Designer Studio — based on{" "}
          <span className="about-hero__badge">nex desktop framework</span>
        </div>
        <div className="about-info-grid">
          {info.map(({ label, value, action, Icon }) =>
            action ? (
              <div key={label} className="about-info-cell about-info-cell--link" onClick={action}>
                <div className="about-info-cell__label">{label}</div>
                <div className="about-info-cell__value about-info-cell__value--link">
                  {value} <Icon size={11} style={{ verticalAlign: "middle", marginLeft: 3 }} />
                </div>
              </div>
            ) : (
              <div key={label} className="about-info-cell">
                <div className="about-info-cell__label">{label}</div>
                <div className="about-info-cell__value">{value}</div>
              </div>
            )
          )}
        </div>
      </div>

      <div className="about-card">
        <div className="about-card__title">Legal notices & disclaimer</div>
        <ul className="about-legal">
          {LEGAL.map((text, i) => <li key={i}>{text}</li>)}
        </ul>
      </div>

      <div className="about-footer">
        <div className="about-footer__logo">
          <VltLogo size="23.5px" staticExpanded />
        </div>
        <div className="about-footer__copy">{packageJson.author}</div>
      </div>

    </div>
  );
}
