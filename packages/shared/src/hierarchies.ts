/**
 * Advanced agency hierarchies (7.5): agency groups with their own depth, branch reports and consolidated statements,
 * moving a sub-agent, and permission templates.
 */
import type { AgencyStatus } from './permissions';
import type { SubAgentPerformance, SubAgentPermission, SubAgentUserRole } from './sub-agents';

/** The deepest a group may allow: levels of sub-agents below a top-level agency. */
export const HIERARCHY_DEPTH_MAX = 5;

export interface AgencyGroupView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  maxDepth: number;
  /** Top-level agencies in the group. */
  agencies: number;
  /** The deepest hierarchy among them now (levels below the top). */
  deepest: number;
  updatedAt: string;
}

export interface AgencyGroupInput {
  code: string;
  name: string;
  description?: string | null;
  maxDepth: number;
}

/** A parent's permission template. */
export interface SubAgentTemplateView {
  id: string;
  name: string;
  description: string | null;
  allowedPermissions: SubAgentPermission[];
  rolePermissions: Partial<Record<SubAgentUserRole, SubAgentPermission[]>>;
  /** Sub-agents following it. */
  subAgents: number;
  updatedAt: string;
}

export interface SubAgentTemplateInput {
  name: string;
  description?: string | null;
  allowedPermissions: SubAgentPermission[];
  rolePermissions?: Partial<Record<SubAgentUserRole, SubAgentPermission[]>>;
}

/** One agency in a branch report: the agency itself (level 0) or one below it. */
export interface BranchRow {
  id: string;
  code: string;
  name: string;
  status: AgencyStatus;
  /** Levels below the agency the report is for. */
  level: number;
  parent: { id: string; code: string } | null;
  balance: number;
  creditLimit: number;
  performance: SubAgentPerformance;
}

export interface BranchReport {
  from: string;
  to: string;
  rows: BranchRow[];
  /** The sub-agents only (level ≥ 1). */
  branchTotals: SubAgentPerformance;
  /** The agency and its whole branch. */
  totals: SubAgentPerformance;
}

/** One agency's wallet over a period, in a consolidated statement. */
export interface ConsolidatedStatementAgency {
  id: string;
  code: string;
  name: string;
  level: number;
  opening: number;
  credits: number;
  debits: number;
  closing: number;
}

export interface ConsolidatedStatementEntry {
  at: string;
  agencyCode: string;
  reference: string;
  kind: string;
  description: string;
  /** Positive = money into that agency's wallet. */
  amount: number;
  /** A move between two wallets in the branch (transfers, commission shares): nets to zero for the branch. */
  internal: boolean;
}

export interface ConsolidatedStatement {
  from: string;
  to: string;
  agencies: ConsolidatedStatementAgency[];
  /** All wallets together; internal moves cancel out. */
  combined: { opening: number; credits: number; debits: number; closing: number; internal: number };
  entries: ConsolidatedStatementEntry[];
  /** True when more entries exist than were returned (the CSV has them all). */
  truncated: boolean;
}

export interface MoveSubAgentInput {
  /** The new parent, or null to make it a top-level agency. */
  parentAgencyId: string | null;
  reason: string;
}
