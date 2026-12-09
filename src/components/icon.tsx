import type { ReactNode } from "react";

export type IconName =
  | "alert"
  | "archive"
  | "arrow-left"
  | "arrow-right"
  | "book"
  | "check"
  | "chevron-down"
  | "chevron-up"
  | "clock"
  | "copy"
  | "database"
  | "download"
  | "edit"
  | "eye"
  | "file"
  | "galaxy"
  | "grid"
  | "graph"
  | "inbox"
  | "lock"
  | "logout"
  | "more"
  | "operations"
  | "plus"
  | "refresh"
  | "search"
  | "settings"
  | "sparkles"
  | "upload"
  | "workflow"
  | "x";

const paths: Record<IconName, ReactNode> = {
  alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5m0 3.2h.01"/></>,
  archive: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M8 4v5m0 4h8"/></>,
  "arrow-left": <><path d="M19 12H5m5 5-5-5 5-5"/></>,
  "arrow-right": <><path d="M5 12h14m-5-5 5 5-5 5"/></>,
  book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22V5.5ZM20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22V5.5Z"/></>,
  check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></>,
  "chevron-down": <><path d="m6 9.5 6 6 6-6"/></>,
  "chevron-up": <><path d="m6 14.5 6-6 6 6"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  copy: <><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6a3 3 0 0 0-3 3v6.5A2.5 2.5 0 0 0 5.5 15"/></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></>,
  database: <><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/></>,
  download: <><path d="M12 4v12m-5-5 5 5 5-5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></>,
  edit: <><path d="M4 20h4l10.5-10.5a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></>,
  file: <><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 12h6m-6 4h6"/></>,
  galaxy: (
    <>
      <ellipse cx="12" cy="12" rx="9.2" ry="3.6" transform="rotate(-24 12 12)" opacity=".35"/>
      <path d="M12 12c1.6-2.6 4.9-3.4 7.1-1.5 2.3 2 1.9 5.6-.8 7.2-3 1.8-7 .5-8.4-2.7-1.2-2.8.3-6 3-7.4"/>
      <path d="M12 12c-1.6 2.6-4.9 3.4-7.1 1.5-2.3-2-1.9-5.6.8-7.2 3-1.8 7-.5 8.4 2.7 1.2 2.8-.3 6-3 7.4" opacity=".75"/>
      <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none"/>
      <circle cx="19.2" cy="6.6" r=".9" fill="currentColor" stroke="none" opacity=".7"/>
    </>
  ),
  grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
  graph: <><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="m8.5 7.5 2.3 7.6m4.7-7.6-2.3 7.6M9 6h6"/></>,
  inbox: <><path d="M4 13h4l2 3h4l2-3h4"/><path d="M5.5 4h13l2.5 9v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6l2.5-9Z"/></>,
  logout: <><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-4 4-4-4-4m4 4H9"/></>,
  more: <><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></>,
  operations: (
    <>
      <ellipse cx="12" cy="12" rx="9" ry="4.4" transform="rotate(-28 12 12)"/>
      <circle cx="12" cy="12" r="2.8"/>
      <circle cx="19.5" cy="7.9" r="1.2" fill="currentColor" stroke="none"/>
    </>
  ),
  plus: <><path d="M12 5v14M5 12h14"/></>,
  refresh: <><path d="M20 11a8 8 0 1 0-.6 4"/><path d="M20 5v6h-6"/></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/></>,
  sparkles: <><path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4L12 3ZM19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14ZM5 14l.8 2.2L8 17l-2.2.8L5 20l-.8-2.2L2 17l2.2-.8L5 14Z"/></>,
  upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></>,
  workflow: <><rect x="3" y="3" width="6" height="6" rx="2"/><rect x="15" y="15" width="6" height="6" rx="2"/><path d="M9 6h4a3 3 0 0 1 3 3v6m-4-3 4 3 4-3"/></>,
  x: <><path d="m6 6 12 12M18 6 6 18"/></>,
};

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.7,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      viewBox="0 0 24 24"
      width={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
    >
      {paths[name]}
    </svg>
  );
}
