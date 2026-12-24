interface IconProps {
  size?: number;
  className?: string;
}

function base(props: IconProps, children: React.ReactNode, viewBox = '0 0 24 24') {
  return (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={props.className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const UploadIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M12 15V3m0 0-4 4m4-4 4 4" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </>,
  );

export const CloseIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M6 6l12 12M18 6 6 18" />
    </>,
  );

export const SwapIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M3 7h13m0 0-4-4m4 4-4 4" />
      <path d="M21 17H8m0 0 4 4m-4-4 4-4" />
    </>,
  );

export const SunIcon = (p: IconProps) =>
  base(
    p,
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4" />
    </>,
  );

export const MoonIcon = (p: IconProps) =>
  base(
    p,
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  );

export const CopyIcon = (p: IconProps) =>
  base(
    p,
    <>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>,
  );

export const DownloadIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </>,
  );

export const CheckIcon = (p: IconProps) =>
  base(
    p,
    <path d="M4 12.5 9 17.5 20 6.5" />,
  );

export const ResetIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </>,
  );

export const ChevronUpIcon = (p: IconProps) =>
  base(p, <path d="M18 15l-6-6-6 6" />);

export const ChevronDownIcon = (p: IconProps) =>
  base(p, <path d="M6 9l6 6 6-6" />);

export const SearchIcon = (p: IconProps) =>
  base(
    p,
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </>,
  );

export const WandIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="m15 4 5 5" />
      <path d="m18 1 5 5" />
      <path d="M2 22l12-12" />
      <path d="M9 3l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" />
    </>,
  );

export const KeyboardIcon = (p: IconProps) =>
  base(
    p,
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M6 12h.001M10 12h.001M14 12h.001M18 12h.001M7 16h10" />
    </>,
  );

export const ShareIcon = (p: IconProps) =>
  base(
    p,
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.59 13.51 6.83 3.98m-.01-10.98-6.82 3.98" />
    </>,
  );

export const FileCodeIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="m10 13-2 2 2 2m4-4 2 2-2 2" />
    </>,
  );

export const PasteIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
    </>,
  );

export const ExpandUpIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M12 19V5m0 0-4 4m4-4 4 4" />
      <path d="M5 3h14" />
    </>,
  );

export const ExpandDownIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M12 5v14m0 0-4-4m4 4 4-4" />
      <path d="M5 21h14" />
    </>,
  );

export const ExpandAllIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M7 8l5-5 5 5" />
      <path d="M7 16l5 5 5-5" />
    </>,
  );

export const PencilIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </>,
  );

export const WrapTextIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M3 6h18" />
      <path d="M3 12h14a3 3 0 1 1 0 6h-3" />
      <path d="m16 16-2 2 2 2" />
      <path d="M3 18h6" />
    </>,
  );

export const HashIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M4 9h16" />
      <path d="M4 15h16" />
      <path d="M10 3 8 21" />
      <path d="m16 3-2 18" />
    </>,
  );

export const ListIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3 6h.01" />
      <path d="M3 12h.01" />
      <path d="M3 18h.01" />
    </>,
  );

export const SlidersIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M21 4h-7" />
      <path d="M10 4H3" />
      <circle cx="12" cy="4" r="2" />
      <path d="M21 12h-9" />
      <path d="M8 12H3" />
      <circle cx="10" cy="12" r="2" />
      <path d="M21 20h-5" />
      <path d="M12 20H3" />
      <circle cx="14" cy="20" r="2" />
    </>,
  );

export const PlusIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M12 5v14M5 12h14" />
    </>,
  );

export const FilterIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M3 6h18M7 12h10M10 18h4" />
    </>,
  );

export const EyeIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>,
  );

export const PanelIcon = (p: IconProps) =>
  base(
    p,
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>,
  );

export const ReviewIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M21 14a2 2 0 0 1-2 2H8l-5 4V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="m9 10 2 2 4-4" />
    </>,
  );

export const UndoIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>,
  );

export const RedoIcon = (p: IconProps) =>
  base(
    p,
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </>,
  );

export const SplitViewIcon = (p: IconProps) =>
  base(
    p,
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </>,
  );

export const UnifiedViewIcon = (p: IconProps) =>
  base(
    p,
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 12h18" />
    </>,
  );

/** Two versions overlap; the lens between them is what they share. */
export const LensMark = ({ size = 28 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="lens-mark">
    <circle className="lens-mark__old" cx="11.5" cy="16" r="9.5" />
    <circle className="lens-mark__new" cx="20.5" cy="16" r="9.5" />
    <path className="lens-mark__lens" d="M16 7.63a9.5 9.5 0 0 1 0 16.74 9.5 9.5 0 0 1 0-16.74Z" />
  </svg>
);
