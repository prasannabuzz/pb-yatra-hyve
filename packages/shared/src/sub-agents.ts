import type { AgencyStatus, Permission } from './permissions';
import type { WalletSummary } from './ledger';

/**
 * Sub-agents (5.6). An approved agency creates sub-agents under it. Each sub-agent is an agency of its own, with
 * its own users, wallet and bookings, inside limits its parent sets: which portal permissions its users can have,
 * how much credit it may draw (never more than the parent's own limit), and the parent's share of the commission
 * it earns. Money only moves between the two wallets as ledger transfers.
 */

/** Permissions a parent can allow a sub-agent's users. Sign-in (`b2b.access`) is always allowed. */
export const SUBAGENT_GRANTABLE_PERMISSIONS = [
  'b2b.profile.manage',
  'b2b.booking.view',
  'b2b.booking.create',
  'b2b.booking.cancel',
  'b2b.customer.manage',
  'b2b.wallet.view',
  'b2b.wallet.topup',
  'b2b.markup.manage',
  'b2b.report.view',
  'b2b.users.manage',
  'b2b.subagent.manage',
] as const satisfies readonly Permission[];
export type SubAgentPermission = (typeof SUBAGENT_GRANTABLE_PERMISSIONS)[number];

/** What a new sub-agent may do unless the parent says otherwise. */
export const DEFAULT_SUBAGENT_PERMISSIONS: readonly SubAgentPermission[] = [
  'b2b.profile.manage',
  'b2b.booking.view',
  'b2b.booking.create',
  'b2b.booking.cancel',
  'b2b.customer.manage',
  'b2b.wallet.view',
  'b2b.wallet.topup',
  'b2b.markup.manage',
  'b2b.report.view',
  'b2b.users.manage',
];

export const SUBAGENT_PERMISSION_LABELS: Record<SubAgentPermission, string> = {
  'b2b.profile.manage': 'Edit its own details',
  'b2b.booking.view': 'See its bookings',
  'b2b.booking.create': 'Search and book',
  'b2b.booking.cancel': 'Cancel bookings',
  'b2b.customer.manage': 'Keep a customer list',
  'b2b.wallet.view': 'See its wallet, statements and invoices',
  'b2b.wallet.topup': 'Top up and repay YatraHyve directly',
  'b2b.markup.manage': 'Set its own markup',
  'b2b.report.view': 'See its reports and commissions',
  'b2b.users.manage': 'Manage its own staff accounts',
  'b2b.subagent.manage': 'Create sub-agents of its own',
};

/** The roles a parent can give a sub-agent's users (their permissions are then limited to what the parent allows). */
export const SUBAGENT_USER_ROLES = ['AGENCY_ADMIN', 'AGENCY_BOOKER', 'AGENCY_ACCOUNTANT'] as const;
export type SubAgentUserRole = (typeof SUBAGENT_USER_ROLES)[number];

export interface SubAgentSettings {
  allowedPermissions: SubAgentPermission[];
  /** The parent's share of the commission the sub-agent earns, 0–100 %. */
  commissionSharePercent: number;
  /** 7.5: the permission template these settings follow (allowed permissions and role limits come from it). */
  templateId?: string | null;
  /** 7.5: role code → what users with that role keep in the sub-agent. A role not listed keeps all. */
  rolePermissions?: Partial<Record<SubAgentUserRole, SubAgentPermission[]>>;
}

/** A sub-agent's figures for a period (bookings made in the period). */
export interface SubAgentPerformance {
  bookings: number;
  ticketed: number;
  cancelled: number;
  /** Sum of what YatraHyve charged for ticketed bookings. */
  sales: number;
  /** Commission the sub-agent earned on them, before the parent's share. */
  commission: number;
  /** Commission shared to the parent (less any reversed) in the period. */
  parentShare: number;
}

export interface SubAgentListItem {
  id: string;
  code: string;
  name: string;
  legalName: string;
  status: AgencyStatus;
  /** Suspended by the parent (which may reactivate it), not by YatraHyve. */
  suspendedByParent: boolean;
  city: string | null;
  email: string;
  users: number;
  wallet: WalletSummary;
  commissionSharePercent: number;
  performance: SubAgentPerformance;
  createdAt: string;
}

export interface SubAgentList {
  subAgents: SubAgentListItem[];
  /** The period the performance figures cover (inclusive Nepal dates). */
  from: string;
  to: string;
  totals: SubAgentPerformance;
  /** Whether this agency may still create sub-agents (hierarchy depth). */
  canCreate: boolean;
  /** Credit this agency can pass on: its own limit. */
  parentCreditLimit: number;
}

export interface SubAgentUserView {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  roles: { code: string; name: string }[];
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface SubAgentMonth {
  /** YYYY-MM, Nepal time. */
  month: string;
  performance: SubAgentPerformance;
}

export interface SubAgentDetail {
  subAgent: SubAgentListItem & {
    panVatNumber: string | null;
    phone: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
  };
  settings: SubAgentSettings;
  /** Permissions the parent can allow at all (it can't pass on what it doesn't have). */
  grantable: SubAgentPermission[];
  users: SubAgentUserView[];
  creditHistory: { id: string; amount: number; reason: string; setBy: string | null; createdAt: string }[];
  statusHistory: { fromStatus: AgencyStatus | null; toStatus: AgencyStatus; reason: string | null; by: string; createdAt: string }[];
  /** The last six months, newest last. */
  months: SubAgentMonth[];
  /** What the parent can still move to it now. */
  parentAvailable: number;
  parentCreditLimit: number;
}

/** Returned once when a sub-agent or one of its users is created: the temporary password to pass on. */
export interface SubAgentUserCreated {
  user: SubAgentUserView;
  temporaryPassword: string;
}

/** Operations' view of an agency's place in a hierarchy. */
export interface AgencyHierarchyView {
  parent: { id: string; code: string; name: string; status: AgencyStatus } | null;
  /** Levels above this agency (0 = a top-level agency). */
  depth: number;
  maxDepth: number;
  /** 7.5: the group of the hierarchy's top-level agency, which sets maxDepth (null: the platform default). */
  group: { id: string; code: string; name: string; maxDepth: number } | null;
  /** 7.5: how many levels the agency's own branch reaches below it. */
  branchHeight: number;
  settings: SubAgentSettings | null;
  subAgents: { id: string; code: string; name: string; status: AgencyStatus; balance: number; creditLimit: number; outstanding: number; commissionSharePercent: number }[];
}
