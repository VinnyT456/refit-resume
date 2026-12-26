import { useEffect, useState } from "react";

// Same drawing as public/logo.svg. The lower piece slides into place once per launch.
let played = false;

export function Logo() {
  const [first] = useState(() => !played); // stable across re-renders, so the animation isn't cut off
  useEffect(() => { played = true; }, []);
  return (
    <svg className={first ? "logo splice" : "logo"} viewBox="100 100 824 824" aria-hidden="true">
      <rect x="100" y="100" width="824" height="824" rx="186" fill="#2647a8" />
      <g>
        <path fill="#fff" d="M300 250h280l100 100v135l-380 80z" />
        <path d="M362 350h170M362 428h240" stroke="#2647a8" strokeWidth="30" strokeLinecap="round" />
      </g>
      <g className="lower">
        <path fill="#aebff0" d="M344 603l380-80v251h-380z" />
        <path d="M406 660h256M406 718h170" stroke="#2647a8" strokeWidth="30" strokeLinecap="round" />
      </g>
    </svg>
  );
}
