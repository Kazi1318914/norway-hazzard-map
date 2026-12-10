// A handful of line icons for the sidebar and the result cards, drawn inline so there is no icon
// font or package to load. 24-unit grid, stroked in the current text colour.

const PATHS = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  close: <path d="M17 7 7 17M7 7l10 10" />,
  pin: (
    <>
      <path d="M12 21s-6.5-5.8-6.5-10.8a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z" />
      <circle cx="12" cy="10.2" r="2.3" />
    </>
  ),
  area: (
    <>
      <circle cx="12" cy="12" r="8" strokeDasharray="3.2 2.6" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  chevron: <path d="m7 10 5 5 5-5" />,
  collapse: <path d="m12 17-5-5 5-5M19 17l-5-5 5-5" />,
  expand: <path d="m5 17 5-5-5-5M12 17l5-5-5-5" />,
  mountain: <path d="M2.5 19.5h19L14.6 7.2l-3.7 6.1-2.4-3.4z" fill="currentColor" stroke="none" />,
  // Result cards
  alert: (
    <>
      <path d="M10.3 4.2 2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
      <path d="M12 9.5v4M12 17h.01" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  question: <path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.6-2.8 2.6M12 17h.01" />,
  minus: <path d="M6 12h12" />,
  restore: <path d="m7 14.5 5-5 5 5" />,
  download: <path d="M12 4v10.5M7.5 10l4.5 4.5 4.5-4.5M5 20h14" />,
  height: <path d="m3 19.5 6.2-10.4 3.9 5.8 2.4-3.6 5.5 8.2z" />,
  cloud: <path d="M7.2 18.5h9.6a4.1 4.1 0 0 0 .5-8.2 5.6 5.6 0 0 0-10.8 1.4 3.4 3.4 0 0 0 .7 6.8z" />,
  drop: <path d="M12 3.5s6 6.3 6 10.4a6 6 0 0 1-12 0c0-4.1 6-10.4 6-10.4z" />,
  pulse: <path d="M3 12h3.5l2.2-6 4.6 12 2.2-6H21" />,
  bolt: <path d="M13 3 5.5 13.5h5.8L10.5 21 18 10.5h-5.8z" />,
  home: <path d="M4 11.2 12 4.5l8 6.7M6.5 9.5v10h11v-10" />,
};

export default function Icon({ name, size = 16, className }) {
  return (
    <svg
      className={"ic-svg" + (className ? ` ${className}` : "")}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
