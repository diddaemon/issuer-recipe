import type { IconName } from "../../core/definition.ts";

const PATHS: Record<IconName, string> = {
  "id-card": "M3 6h18v12H3z M7 10a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M6 16c.6-1.8 2-2.6 3-2.6s2.4.8 3 2.6 M14 10h4 M14 13h4",
  briefcase: "M3 8h18v11H3z M9 8V5h6v3 M3 13h18",
  car: "M5 16h14v-4l-2-5H7l-2 5z M5 12h14 M7 16v2 M17 16v2 M8 14h.01 M16 14h.01",
  home: "M4 11l8-6 8 6 M6 10v9h12v-9 M10 19v-5h4v5",
  heart: "M12 19s-7-4.4-7-9.5A3.5 3.5 0 0 1 12 7a3.5 3.5 0 0 1 7 2.5C19 14.6 12 19 12 19z",
  school: "M3 9l9-4 9 4-9 4z M7 11v4c0 1.5 2.2 3 5 3s5-1.5 5-3v-4",
  leaf: "M5 19c0-8 5-13 14-14-1 9-6 14-14 14z M5 19l7-7",
  scales: "M12 4v16 M6 20h12 M5 8h14 M5 8l-2 6h4z M19 8l-2 6h4z",
  people: "M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6z M3 19c.8-3 3.2-5 6-5s5.2 2 6 5 M16 11a2.5 2.5 0 1 0 0-5 M17 14c2 .4 3.4 2 4 5",
  building: "M4 20h16 M6 20V9l6-4 6 4v11 M9 12v5 M12 12v5 M15 12v5",
  map: "M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z M9 4v14 M15 6v14",
  document: "M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6",
};

/** A category icon, drawn in the current text color. Decorative. */
export function Icon({ name, size = 28 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="issuer-icon">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Chevron() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="issuer-chevron">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="issuer-arrow">
      <path d="M5 12h14 M13 6l6 6-6 6" />
    </svg>
  );
}
