import React from 'react';

interface IconProps {
  size?: number;
}

const baseProps = (size = 20): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

export function ToyBlocksIcon({ size = 22 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="13" width="8" height="8" rx="2" />
      <rect x="13" y="13" width="8" height="8" rx="2" />
      <rect x="8" y="3" width="8" height="8" rx="2" />
      <path d="M12 6.5v1" />
    </svg>
  );
}

export function HomeIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
      <path d="M9 21v-6h6v6" />
    </svg>
  );
}

export function RegisterIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="4" y="4" width="16" height="10" rx="2" />
      <path d="M2 18h20v2H2z" />
      <path d="M6 14v4M18 14v4M8 8h3M8 11h2M15 8h1" />
    </svg>
  );
}

export function UsersIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="9" cy="7" r="3.5" />
      <path d="M2.5 20v-1.2a6.2 6.2 0 0 1 13 0V20" />
      <circle cx="17.5" cy="8.5" r="2.5" />
      <path d="M21.5 20v-1a4.5 4.5 0 0 0-3.5-4.4" />
    </svg>
  );
}

export function BranchIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M3 9l1.8-5h14.4L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 12v8h14v-8" />
      <path d="M10 20v-5h4v5" />
    </svg>
  );
}

export function LinkBranchIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="6" cy="6" r="3" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="12" cy="18" r="3" />
      <path d="M8.5 7.8 10.7 15M15.5 7.8 13.3 15" />
    </svg>
  );
}

export function PackageIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12 2 3.5 6.7v10.6L12 22l8.5-4.7V6.7L12 2Z" />
      <path d="M3.5 6.7 12 11.4l8.5-4.7" />
      <path d="M12 11.4V22" />
      <path d="m7.8 4.3 8.5 4.7" />
    </svg>
  );
}

export function TagIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12.6 3H5a2 2 0 0 0-2 2v7.6a2 2 0 0 0 .6 1.4l7.4 7.4a2 2 0 0 0 2.8 0l7.6-7.6a2 2 0 0 0 0-2.8L14 3.6a2 2 0 0 0-1.4-.6Z" />
      <circle cx="7.5" cy="7.5" r="1.2" />
    </svg>
  );
}

export function BarcodeIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14" />
    </svg>
  );
}

export function SearchIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  );
}

export function ImageIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m21 15-4.7-4.7a1.5 1.5 0 0 0-2.1 0L6 18.5" />
    </svg>
  );
}

export function InventoryIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4.5h6v2.5H9z" />
      <path d="M8.5 11h7M8.5 14.5h7M8.5 18h4.5" />
    </svg>
  );
}

export function CartIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="17" cy="20" r="1.5" />
      <path d="M3 4h2.5l2.2 11h10.8l2-8H6.2" />
    </svg>
  );
}

export function CashIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.8" />
      <path d="M6 9.5h.01M18 14.5h.01" />
    </svg>
  );
}

export function ReceiptIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M5 3h14v18l-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6-2.4-1.6L5 21V3Z" />
      <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
    </svg>
  );
}

export function ImportReviewIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  );
}

export function LockIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function ChartBarIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M3 3v18h18" />
      <rect x="7" y="11" width="3" height="6" rx="0.8" />
      <rect x="12.5" y="7" width="3" height="10" rx="0.8" />
      <rect x="18" y="4" width="3" height="13" rx="0.8" />
    </svg>
  );
}

export function LogoutIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

export function MenuIcon({ size = 22 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function PlusIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function RefreshIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M21 12a9 9 0 1 1-2.6-6.4" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function AlertIcon({ size = 19 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4.5M12 16h.01" />
    </svg>
  );
}

export function CheckCircleIcon({ size = 19 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.3 2.3 2.3 4.8-5" />
    </svg>
  );
}

export function ShieldIcon({ size = 19 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12 2 4 5v6c0 5.1 3.1 8.5 8 11 4.9-2.5 8-5.9 8-11V5z" />
      <path d="m8.8 12 2.2 2.2 4.4-4.6" />
    </svg>
  );
}

export function SidebarCollapseIcon({
  size = 18,
  collapsed = false,
}: IconProps & { collapsed?: boolean }) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
      {collapsed ? <path d="m13 9 3 3-3 3" /> : <path d="m15 9-3 3 3 3" />}
    </svg>
  );
}

export function QrCodeIcon({ size = 19 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3" />
    </svg>
  );
}

export function MoreIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="5" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="19" cy="12" r="1.4" />
    </svg>
  );
}

export function MailIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </svg>
  );
}

export function EyeIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function EyeOffIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M10.6 5.1A9.6 9.6 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.6 3.5M6.2 6.2A15.6 15.6 0 0 0 2.5 12S6 19 12 19a9 9 0 0 0 5.2-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      <path d="m3 3 18 18" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export function MinusIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function TrashIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 7h16" />
      <path d="M10 11v6M14 11v6" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
    </svg>
  );
}

/** Arqueo: portapapeles con verificación (conteo de cierre). */
export function ClipboardCheckIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1" />
      <path d="m9 13 2 2 4-4" />
    </svg>
  );
}

/** Varias cajas registradoras: para la administración de cajas de cada sucursal. */
export function RegistersIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="2.5" y="5" width="8" height="7" rx="1.5" />
      <rect x="13.5" y="5" width="8" height="7" rx="1.5" />
      <path d="M2 19h20M4.5 12v7M8.5 12v7M15.5 12v7M19.5 12v7M5 8.5h3M16 8.5h3" />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function CloseIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function ArrowUpRightIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  );
}

export function ClockIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

/** Bitácora: reloj con flecha hacia atrás (historial). */
export function HistoryIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M3.5 4.5V8.5h4" />
      <path d="M12 8v4.2l2.8 1.8" />
    </svg>
  );
}

export function PrintIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M7 8V3h10v5" />
      <path d="M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <path d="M7 14h10v7H7z" />
    </svg>
  );
}

/** Traslado: mercadería que va de una sucursal a otra. */
export function TransferIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 8h15" />
      <path d="m15 4 4 4-4 4" />
      <path d="M20 16H5" />
      <path d="m9 12-4 4 4 4" />
    </svg>
  );
}

export function DownloadIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12 4v11" />
      <path d="m7.5 11 4.5 4.5 4.5-4.5" />
      <path d="M5 20h14" />
    </svg>
  );
}

export function CalendarIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
    </svg>
  );
}

export function SettingsIcon({ size = 20 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

export function BellIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

export function InstallAppIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M12 7v7M9 11.5l3 3 3-3M10.5 18.5h3" />
    </svg>
  );
}

export function CreditCardIcon({ size = 20 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M6.5 14.5h4M14.5 14.5h3" />
    </svg>
  );
}
