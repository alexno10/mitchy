import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

export function CheckGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="2.5" y="2.5" width="15" height="15" />
      <path d="M6 10.2 8.7 13 14.2 7.2" />
    </svg>
  );
}

export function GaugeGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M3 14a7 7 0 1 1 14 0" />
      <path d="M10 14 14 9" />
      <path d="M3 16.5h14" />
    </svg>
  );
}

export function CrossGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="2.5" y="2.5" width="15" height="15" />
      <path d="M7 7 13 13M13 7 7 13" />
    </svg>
  );
}

export function ProbeGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />
      <rect x="7.5" y="7.5" width="5" height="5" />
    </svg>
  );
}

export function SearchGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.5 13.5 17 17" />
    </svg>
  );
}

export function CopyGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <rect x="7" y="7" width="10" height="10" />
      <path d="M13 7V3H3v10h4" />
    </svg>
  );
}

export function TickGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M4.5 10.5 8.2 14.2 15.8 6.2" />
    </svg>
  );
}

export function ShareGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M10 3v9M6.5 6.5 10 3l3.5 3.5" />
      <path d="M4 11.5V17h12v-5.5" />
    </svg>
  );
}

export function TerminalGlyph(props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M4 6 8.5 10 4 14M10.5 14H16" />
    </svg>
  );
}
