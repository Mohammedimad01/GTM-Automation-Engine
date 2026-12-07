import {
  BarChart3,
  Building2,
  Cable,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  Settings,
  Sparkles,
  Target,
  Users,
  Workflow,
} from "lucide-react";

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  /** One-line purpose, shown as the page subtitle. */
  description: string;
  /** Development phase in which the module becomes functional. */
  phase: number;
};

export type NavGroup = {
  label: string;
  items: NavItem[];
};

export const navigation: NavGroup[] = [
  {
    label: "Overview",
    items: [
      {
        title: "Dashboard",
        href: "/",
        icon: LayoutDashboard,
        description: "GTM performance at a glance.",
        phase: 3,
      },
      {
        title: "Analytics",
        href: "/analytics",
        icon: BarChart3,
        description: "Funnel, pipeline, outreach and sync reporting.",
        phase: 7,
      },
    ],
  },
  {
    label: "Prospecting",
    items: [
      {
        title: "Leads",
        href: "/leads",
        icon: Users,
        description: "Add, import, search and manage prospects.",
        phase: 3,
      },
      {
        title: "Companies",
        href: "/companies",
        icon: Building2,
        description: "Company profiles, enrichment history and contacts.",
        phase: 3,
      },
      {
        title: "ICP Builder",
        href: "/icp",
        icon: Target,
        description: "Define who you sell to, and who you don't.",
        phase: 4,
      },
    ],
  },
  {
    label: "Intelligence",
    items: [
      {
        title: "AI Qualification",
        href: "/qualification",
        icon: Sparkles,
        description: "Score leads 0–100 against your ICP, with reasoning.",
        phase: 4,
      },
      {
        title: "AI Outreach",
        href: "/outreach",
        icon: Mail,
        description: "Personalized drafts with human approval before sending.",
        phase: 4,
      },
    ],
  },
  {
    label: "Operations",
    items: [
      {
        title: "Automation Center",
        href: "/automations",
        icon: Workflow,
        description: "n8n workflows, executions and failures.",
        phase: 5,
      },
      {
        title: "CRM Integration",
        href: "/crm",
        icon: Cable,
        description: "HubSpot field mapping and contact synchronization.",
        phase: 6,
      },
      {
        title: "Settings",
        href: "/settings",
        icon: Settings,
        description: "Integration status and workspace configuration.",
        phase: 1,
      },
    ],
  },
];

export const navItems: NavItem[] = navigation.flatMap((group) => group.items);

/** Find the nav item for a route. Nested routes match their section (e.g. /leads/123 → Leads). */
export function getNavItem(pathname: string): NavItem | undefined {
  if (pathname === "/") return navItems.find((item) => item.href === "/");
  return navItems
    .filter((item) => item.href !== "/")
    .find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
}

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
