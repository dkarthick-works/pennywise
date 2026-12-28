import type { SVGProps } from "react";

interface IcProps extends SVGProps<SVGSVGElement> {
  size?: number;
  fill?: string;
}

function Ic({ size = 18, fill, children, ...p }: IcProps) {
  return (
    <svg
      className="nav-ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ?? "none"}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...p}
    >
      {children}
    </svg>
  );
}

export const IconSms = (p: IcProps) => (
  <Ic {...p}>
    <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z" />
    <path d="M7 9h10M7 13h6" />
  </Ic>
);

export const IconDashboard = (p: IcProps) => (
  <Ic {...p}>
    <rect x="3" y="3" width="7" height="9" rx="1.5" />
    <rect x="14" y="3" width="7" height="5" rx="1.5" />
    <rect x="14" y="12" width="7" height="9" rx="1.5" />
    <rect x="3" y="16" width="7" height="5" rx="1.5" />
  </Ic>
);
export const IconEvents = (p: IcProps) => (
  <Ic {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 11h18M8 15h3M8 18h7" /></Ic>
);
export const IconRecord = (p: IcProps) => (
  <Ic {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 8h8M8 12h8M8 16h5" />
  </Ic>
);
export const IconSettings = (p: IcProps) => (
  <Ic {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .32 1.76l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.6 1.6 0 0 0-2.73 1.13V21a2 2 0 1 1-4 0v-.09A1.6 1.6 0 0 0 6.7 19.4a1.6 1.6 0 0 0-1.76.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 2.6 14H2.5a2 2 0 1 1 0-4h.09A1.6 1.6 0 0 0 4.6 8.7a1.6 1.6 0 0 0-.32-1.76l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6h.4A1.6 1.6 0 0 0 11 2.6V2.5a2 2 0 1 1 4 0v.09A1.6 1.6 0 0 0 17.3 4.6a1.6 1.6 0 0 0 1.76-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 21.4 9v.4a1.6 1.6 0 0 0 1.1 1.6" />
  </Ic>
);
export const IconProfile = (p: IcProps) => (
  <Ic {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c0-4 3.6-6 8-6s8 2 8 6" />
  </Ic>
);
export const IconAdmin = (p: IcProps) => (
  <Ic {...p}>
    <path d="M12 3l7 3v5c0 4.6-2.9 8.2-7 10-4.1-1.8-7-5.4-7-10V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </Ic>
);
export const IconChevL = (p: IcProps) => (
  <Ic {...p}><path d="M15 6l-6 6 6 6" /></Ic>
);
export const IconChevR = (p: IcProps) => (
  <Ic {...p}><path d="M9 6l6 6-6 6" /></Ic>
);
export const IconChevD = (p: IcProps) => (
  <Ic {...p}><path d="M6 9l6 6 6-6" /></Ic>
);
export const IconGrip = (p: IcProps) => (
  <Ic {...p} strokeWidth={3} strokeLinecap="round"><path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" /></Ic>
);
export const IconTrash = (p: IcProps) => (
  <Ic {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3" /></Ic>
);
export const IconPencil = (p: IcProps) => (
  <Ic {...p}><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" /><path d="M14.5 6.5l3 3" /></Ic>
);
export const IconPlus = (p: IcProps) => (
  <Ic {...p}><path d="M12 5v14M5 12h14" /></Ic>
);
export const IconX = (p: IcProps) => (
  <Ic {...p}><path d="M6 6l12 12M18 6l-12 12" /></Ic>
);
export const IconMenu = (p: IcProps) => (
  <Ic {...p}><path d="M4 6h16M4 12h16M4 18h16" /></Ic>
);
export const IconArrowR = (p: IcProps) => (
  <Ic {...p}><path d="M5 12h14M13 6l6 6-6 6" /></Ic>
);
export const IconLock = (p: IcProps) => (
  <Ic {...p}>
    <rect x="4" y="10" width="16" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </Ic>
);
export const IconMail = (p: IcProps) => (
  <Ic {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 7 9-7" />
  </Ic>
);
export const IconLogout = (p: IcProps) => (
  <Ic {...p}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="M16 17l5-5-5-5M21 12H9" />
  </Ic>
);
export const IconWallet = (p: IcProps) => (
  <Ic {...p}>
    <rect x="3" y="6" width="18" height="14" rx="2" />
    <path d="M3 10h18M16 14h2" />
  </Ic>
);
export const IconTrend = (p: IcProps) => (
  <Ic {...p}><path d="M3 17l6-6 4 4 8-8M21 7v5M21 7h-5" /></Ic>
);
export const IconCreditCard = (p: IcProps) => (
  <Ic {...p}>
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <path d="M2 10h20M6 15h4" />
  </Ic>
);
export const IconInsights = (p: IcProps) => (
  <Ic {...p}>
    <path d="M12 3l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V7l8-4z" />
    <path d="M9 12l2 2 4-4" />
  </Ic>
);
export const IconShield = (p: IcProps) => (
  <Ic {...p}>
    <path d="M12 3l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V7l8-4z" />
    <path d="M9 12l2 2 4-4" />
  </Ic>
);
export const IconEye = (p: IcProps) => (
  <Ic {...p}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </Ic>
);
export const IconEyeOff = (p: IcProps) => (
  <Ic {...p}>
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" />
    <path d="M1 1l22 22" />
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
  </Ic>
);
export const IconCheck = (p: IcProps) => (
  <Ic {...p}><path d="M5 12l5 5L20 6" /></Ic>
);
export const IconDownload = (p: IcProps) => (
  <Ic {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </Ic>
);
export const IconExport = (p: IcProps) => (
  <Ic {...p}>
    <path d="M14 3h5v5" />
    <path d="M10 14L19 5" />
    <rect x="4" y="7" width="12" height="14" rx="2" />
    <path d="M8 13h4M8 17h5" />
  </Ic>
);
export const IconCategories = (p: IcProps) => (
  <Ic {...p}>
    <path d="M4 7h6M4 12h6M4 17h6" />
    <path d="M14 7l6 3-6 3V7z" />
  </Ic>
);
export const IconReserves = (p: IcProps) => (
  <Ic {...p}>
    <path d="M4 9h16v11H4zM7 9V6h10v3M8 14h8M8 17h5" />
  </Ic>
);
export const IconLent = (p: IcProps) => (
  <Ic {...p}>
    <circle cx="14" cy="6" r="4" />
    <path d="M2 12h5l4 2h3a2 2 0 0 1 0 4h-4" />
    <path d="M16 16l3.5-1.75a1.75 1.75 0 0 1 1.75 3L14 22 5 19H2" />
  </Ic>
);
export const IconChit = (p: IcProps) => (
  <Ic {...p}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v8M9 10.5h4.5a1.5 1.5 0 0 1 0 3H9" />
  </Ic>
);
export const IconZap = (p: IcProps) => (
  <Ic {...p}><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></Ic>
);
export const IconWrench = (p: IcProps) => (
  <Ic {...p}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z" /></Ic>
);
export const IconCalendar = (p: IcProps) => (
  <Ic {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 11h18" /></Ic>
);
export const IconSparkles = (p: IcProps) => (
  <Ic {...p}>
    <path d="M12 3l1.6 4.8L18.5 9.5 13.6 11.2 12 16l-1.6-4.8L5.5 9.5l4.9-1.7L12 3z" />
    <path d="M19 14.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z" />
    <path d="M5 15.5l.5 1.4 1.4.5-1.4.5L5 19.3l-.5-1.4-1.4-.5 1.4-.5.5-1.4z" />
  </Ic>
);
export const IconGithub = ({ size = 18, ...p }: IcProps) => (
  <svg
    className="nav-ic"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    {...p}
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
    />
  </svg>
);

export const IconSearch = (p: IcProps) => (
  <Ic {...p}><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></Ic>
);
