import { createContext, useContext } from 'react';
import type { Permission } from '@yatrahyve/shared';

/** The signed-in staff member, as returned by /api/admin/auth/me. */
export interface Admin {
  id: string;
  email: string;
  fullName: string;
  /** Primary role code (display only — never use it for access decisions). */
  role: string | null;
  roles: { code: string; name: string }[];
  /** Effective permissions; the server enforces the same list on every request. */
  permissions: Permission[];
}

export interface AdminContextValue {
  admin: Admin;
  /** True when the staff member holds ANY of the given permissions. Hides UI only; the API decides. */
  can: (...perms: Permission[]) => boolean;
  /** True in the design preview (/preview/admin): data comes from src/demo, nothing reaches the API. */
  demo: boolean;
}

export const AdminCtx = createContext<AdminContextValue | null>(null);
export const useAdmin = () => useContext(AdminCtx)!;
