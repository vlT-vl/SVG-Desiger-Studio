import { useId } from "react";
import centuryGothicUrl from "../../../res/CenturyGothic.ttf?url";

const PIECES = [
  {
    id: "l",
    d: "M100 10 L126 50 L64 139 C54 153 54 166 64 180 L126 265 L100 302 L18 188 C-6 155 -6 155 18 122 Z",
  },
  {
    id: "r",
    d: "M121 0 L252 0 C266 0 274 8 283 22 L357 134 C366 148 366 163 357 177 L282 289 C273 303 264 311 248 311 L121 311 L146 270 L229 270 C239 270 246 266 252 257 L313 169 C319 160 319 151 313 142 L252 54 C246 46 239 42 229 42 L146 42 Z",
  },
];

const WORD = ["n", "e", "x"];

const SIZES = { main: "2.75rem", small: "1.5rem" };

export function NexLogo({ animated = true, className = "", size = "main", delay = 0.1 }) {
  const gradId = `nxm-grad-${useId().replace(/:/g, "")}`;
  const classes = ["nxm", animated ? "" : "nxm-static", className].filter(Boolean).join(" ");

  return (
    <>
      <style>{`
        @font-face {
          font-family: "Century Gothic nex";
          src: url("${centuryGothicUrl}") format("truetype");
          font-weight: 400;
          font-style: normal;
          font-display: block;
        }
      `}</style>
      <div
        className={classes}
        style={{ "--nxm-size": SIZES[size] ?? size, "--nxm-delay": `${delay}s` }}
        role="img"
        aria-label="nex"
      >
        <svg className="nxm-cube" viewBox="0 0 364 311" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="364" y2="311" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#001BFF" />
              <stop offset="50%" stopColor="#007BFF" />
              <stop offset="100%" stopColor="#00D4FF" />
            </linearGradient>
          </defs>
          {PIECES.map(({ id, d }) => (
            <g className={`nxm-piece nxm-piece-${id}`} key={id}>
              <path className="nxm-fill" fill={`url(#${gradId})`} d={d} />
              <path className="nxm-line" pathLength="1" fill="none" stroke={`url(#${gradId})`} d={d} />
              <path className="nxm-run" pathLength="1" fill="none" d={d} />
            </g>
          ))}
        </svg>
        <span className="nxm-word" aria-hidden="true">
          {WORD.map((letter, index) => (
            <span className="nxm-letter" style={{ "--nxm-i": index }} key={letter}>
              {letter}
            </span>
          ))}
        </span>
      </div>
    </>
  );
}

export default NexLogo;
