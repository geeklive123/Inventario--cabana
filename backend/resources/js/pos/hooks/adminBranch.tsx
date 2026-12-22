import { forgetBranchViews } from '../utils/viewMemory';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { listAssignedBranches } from '../api/client';
import type { Branch } from '../types/api';

/**
 * Sucursal activa de administración. Se elige una vez en el menú y la usan Panel,
 * Inventario, Reportes, Precios y stock e Incidencias QR. Las cajeras no tienen
 * proveedor: sus pantallas siguen eligiendo la sucursal por su caja.
 */
export interface AdminBranchScope {
  branches: Branch[];
  branchId: number | null;
  branch: Branch | null;
  loading: boolean;
  setBranchId: (id: number) => void;
}

const AdminBranchContext = createContext<AdminBranchScope | null>(null);

const storageKey = (userId: number) => `cabana:admin-branch:${userId}`;

export function readStoredBranch(userId: number): number | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const id = raw === null ? NaN : Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/** Elige la sucursal guardada si sigue asignada; si no, la primera. */
export function pickBranch(branches: Branch[], stored: number | null): number | null {
  if (branches.length === 0) return null;
  if (stored !== null && branches.some((b) => b.id === stored)) return stored;
  return branches[0].id;
}

export function AdminBranchProvider({ userId, children }: { userId: number; children: React.ReactNode }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchIdState] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listAssignedBranches()
      .then((list) => {
        if (cancelled) return;
        setBranches(list);
        setBranchIdState(pickBranch(list, readStoredBranch(userId)));
      })
      .catch(() => {
        if (!cancelled) setBranches([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const setBranchId = useCallback(
    (id: number) => {
      setBranchIdState(id);
      forgetBranchViews();
      try {
        localStorage.setItem(storageKey(userId), String(id));
      } catch {
        /* almacenamiento no disponible: no es crítico */
      }
    },
    [userId],
  );

  const value = useMemo<AdminBranchScope>(
    () => ({
      branches,
      branchId,
      branch: branches.find((b) => b.id === branchId) ?? null,
      loading,
      setBranchId,
    }),
    [branches, branchId, loading, setBranchId],
  );

  return <AdminBranchContext.Provider value={value}>{children}</AdminBranchContext.Provider>;
}

/** Devuelve la sucursal activa de administración, o null fuera del proveedor (cajeras). */
export function useAdminBranch(): AdminBranchScope | null {
  return useContext(AdminBranchContext);
}
