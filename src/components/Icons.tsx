/** Stroke icons in the app's style (decorative: buttons carry their own labels). */
import { useId, type SVGProps } from "react";

type Props = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 18, children, fill = "none", ...rest }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={fill === "none" ? "currentColor" : "none"}
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const EyeIcon = (p: Props) => <Icon {...p}><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></Icon>;
export const PlayIcon = (p: Props) => <Icon fill="currentColor" {...p}><path d="M7 4.5v15l12.5-7.5z" /></Icon>;
export const PauseIcon = (p: Props) => <Icon fill="currentColor" {...p}><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></Icon>;
export const PlusIcon = (p: Props) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const CheckIcon = (p: Props) => <Icon strokeWidth={2.6} {...p}><path d="M5 12l5 5L20 7" /></Icon>;
/** Filled marks (DownloadMark): a dark glyph on a disc of the current color. */
const Disc = ({ children, ...p }: Props) => (
  <Icon {...p}><circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" /><g stroke="#030b0a" strokeWidth={2.4}>{children}</g></Icon>
);
export const CheckCircleIcon = (p: Props) => <Disc {...p}><path d="M7.5 12.2l3 3 6-6.2" /></Disc>;
export const ClockIcon = (p: Props) => <Disc {...p}><path d="M12 7v5.2l3.2 2" /></Disc>;
export const AlertCircleIcon = (p: Props) => <Disc {...p}><path d="M12 7v6M12 16.6v.2" /></Disc>;
export const InfoIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></Icon>;
export const ChevronLeft = (p: Props) => <Icon strokeWidth={2.4} {...p}><path d="M15 5l-7 7 7 7" /></Icon>;
export const ChevronRight = (p: Props) => <Icon strokeWidth={2.4} {...p}><path d="M9 5l7 7-7 7" /></Icon>;
export const ChevronDown = (p: Props) => <Icon strokeWidth={2.4} {...p}><path d="M6 9l6 6 6-6" /></Icon>;
export const CloseIcon = (p: Props) => <Icon strokeWidth={2.4} {...p}><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const SearchIcon = (p: Props) => <Icon strokeWidth={2.2} {...p}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></Icon>;
export const CloudDown = (p: Props) => <Icon {...p}><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 7.9" /><path d="M12 12v8M9 17l3 3 3-3" /></Icon>;
export const LayersIcon = (p: Props) => <Icon {...p}><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></Icon>;
export const StarIcon = (p: Props) => <Icon {...p}><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" /></Icon>;
export const BellIcon = (p: Props) => <Icon {...p}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></Icon>;
export const TrailerIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 9.5v5l4.5-2.5z" fill="currentColor" /></Icon>;
export const FolderIcon = (p: Props) => <Icon {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>;
export const FilmIcon = (p: Props) => <Icon {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></Icon>;
export const PencilIcon = (p: Props) => <Icon strokeWidth={2.4} {...p}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /></Icon>;
export const PhotoIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M21 15l-4.5-4.5L7 19" /></Icon>;
export const TrashIcon = (p: Props) => <Icon {...p}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></Icon>;
export const GearIcon = (p: Props) => <Icon strokeWidth={1.8} {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></Icon>;
export const SparkIcon = (p: Props) => <Icon {...p}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></Icon>;
export const HistoryIcon = (p: Props) => <Icon {...p}><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" /><path d="M3 4.5V9h4.5" /><path d="M12 7.5v4.8l3 1.8" /></Icon>;
export const DiceIcon = (p: Props) => <Icon strokeWidth={1.6} {...p}><rect x="4" y="4" width="16" height="16" rx="3.5" /><circle cx="9" cy="9" r="1.2" fill="currentColor" /><circle cx="15" cy="15" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></Icon>;
export const SubtitlesIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 13h4M13 13h4M7 16h7" /></Icon>;
export const FullscreenIcon = (p: Props) => <Icon {...p}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Icon>;
export const PipIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="18" height="14" rx="2.5" /><rect x="12" y="11" width="7" height="6" rx="1.2" fill="currentColor" /></Icon>;
export const RefreshIcon = (p: Props) => <Icon {...p}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></Icon>;
export const LockIcon = (p: Props) => <Icon {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></Icon>;
export const MoreIcon = (p: Props) => <Icon fill="currentColor" {...p}><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></Icon>;
export const Back10 = (p: Props) => (
  <Icon strokeWidth={1.8} {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4h4" /><text x="12" y="15.2" fontSize="7" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text></Icon>
);
export const Forward10 = (p: Props) => (
  <Icon strokeWidth={1.8} {...p}><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v4h-4" /><text x="12" y="15.2" fontSize="7" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text></Icon>
);
/** Arcana's hand of three cards, the middle one with the play button; the gap around it is see-through.
 * The artwork comes from the native app's brand/make.py, like the icons in public/. `size` is its height. */
export const Mark = ({ size = 28 }: { size?: number }) => {
  const id = useId();
  const card = { x: 187.1, y: 118.95, width: 117.2, height: 188.5, rx: 14.3 };
  return (
    <svg className="mark" viewBox="79.3 106.9 332.8 231.4" width={(size * 332.8) / 231.4} height={size} aria-hidden="true">
      <mask id={id}>
        <rect x="70" y="100" width="352" height="246" fill="#fff" />
        <rect x="175.2" y="107.05" width="141" height="212.3" rx="26.2" fill="#000" />
      </mask>
      <g mask={`url(#${id})`}>
        <rect {...card} fill="#17846f" transform="translate(-76.3 18.3) rotate(-27 245.7 213.2)" />
        <rect {...card} fill="#e8a147" transform="translate(76.3 18.3) rotate(27 245.7 213.2)" />
      </g>
      <rect {...card} fill="#f5ead8" />
      <path d="M217.1 175.9 285 213.25 217.1 250.6Z" fill="#e8a147" stroke="#e8a147" strokeWidth="11.8" strokeLinejoin="round" />
    </svg>
  );
};
/** The name in its own lettering (public/wordmark.svg), in the color of the text around it. */
export const Wordmark = () => <span className="wordmark" role="img" aria-label="Arcana" />;
