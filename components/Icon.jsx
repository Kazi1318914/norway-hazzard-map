// A handful of line icons for the sidebar, drawn inline so there is no icon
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
