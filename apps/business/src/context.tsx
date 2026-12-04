import { createContext, useContext, type ReactNode } from 'react';
import type { Permission } from '@yatrahyve/shared';
import type { AgencyUser } from './api';

interface Ctx {
  user: AgencyUser;
  /** The agency can do business (not just follow its application). */
  approved: boolean;
  can: (p: Permission) => boolean;
  logout: () => void;
  /** Re-read the session (after the agency's status may have changed). */
  refresh: () => Promise<void>;
}

const C = createContext<Ctx | null>(null);
export const useBusiness = () => useContext(C)!;

export function BusinessProvider({ user, logout, refresh, children }: { user: AgencyUser; logout: () => void; refresh: () => Promise<void>; children: ReactNode }) {
  // The server sends effective permissions, so the portal never special-cases roles.
  const can = (p: Permission) => user.permissions.includes(p);
  return <C.Provider value={{ user, approved: user.agency.status === 'APPROVED', can, logout, refresh }}>{children}</C.Provider>;
}
