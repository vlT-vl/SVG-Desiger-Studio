import { useId } from "react";
import "../styles/SvgDesignerIcon.css";

export default function SvgDesignerIcon({ size = 512, scheme = "auto", animated = true, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const bg = `sds-bg-${uid}`;
  const accent = `sds-accent-${uid}`;
  const shadow = `sds-shadow-${uid}`;
  const classes = ["sds-icon", scheme === "dark" ? "sds-icon--dark" : "", animated ? "sds-icon--animated" : "", className].filter(Boolean).join(" ");

  return (
    <svg className={classes} viewBox="0 0 512 512" width={size} height={size} role="img" aria-label="SVG Designer Studio">
      <defs>
        <linearGradient id={bg} x1="64" y1="48" x2="448" y2="464" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: "var(--sds-bg-start)" }} />
          <stop offset="100%" style={{ stopColor: "var(--sds-bg-end)" }} />
        </linearGradient>
        <linearGradient id={accent} x1="140" y1="120" x2="380" y2="390" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: "var(--sds-accent-start)" }} />
          <stop offset="100%" style={{ stopColor: "var(--sds-accent-end)" }} />
        </linearGradient>
        <filter id={shadow} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="18" stdDeviation="16" floodColor="#000000" style={{ floodOpacity: "var(--sds-shadow-opacity)" }} />
        </filter>
      </defs>
      <rect className="sds-icon__tile" x="32" y="32" width="448" height="448" rx="88" fill={`url(#${bg})`} />
      <circle className="sds-icon__soft" cx="256" cy="256" r="150" style={{ fill: "var(--sds-soft-fill)", opacity: "var(--sds-soft-opacity)" }} />
      <path
        className="sds-icon__ring"
        pathLength="1"
        d="M256 148 C316 148 364 196 364 256 C364 316 316 364 256 364 C196 364 148 316 148 256 C148 196 196 148 256 148Z"
        fill="none"
        stroke={`url(#${accent})`}
        strokeWidth="24"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={`url(#${shadow})`}
      />
      <g className="sds-icon__pen">
        <g transform="translate(312 300) rotate(-16)" filter={`url(#${shadow})`}>
          <path d="M0 0 L86 28 L34 96 Z" style={{ fill: "var(--sds-pen-fill)", stroke: "var(--sds-pen-stroke)" }} strokeWidth="8" strokeLinejoin="round" />
        </g>
      </g>
    </svg>
  );
}
