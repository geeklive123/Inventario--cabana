import { useId } from 'react';
import { useAdminBranch } from '../hooks/adminBranch';
import { BranchIcon } from './Icons';

interface BranchSwitcherProps {
  /** `dark` para el menú lateral, `light` para la tarjeta de cuenta en móvil. */
  tone?: 'dark' | 'light';
}

/** Selector de la sucursal activa de administración. Con una sola sucursal solo la muestra. */
export function BranchSwitcher({ tone = 'dark' }: BranchSwitcherProps) {
  const scope = useAdminBranch();
  const id = useId();
  if (!scope) return null;

  const { branches, branchId, branch, loading, setBranchId } = scope;
  const single = branches.length <= 1;
  const value = loading ? 'Cargando…' : branch?.name ?? 'Sin sucursal asignada';

  return (
    <div className={`mj-branch-switcher is-${tone} ${single ? 'is-static' : ''}`}>
      <span className="mj-branch-switcher-icon" aria-hidden="true">
        <BranchIcon size={18} />
      </span>
      <span className="mj-branch-switcher-text">
        {single ? (
          <span className="mj-branch-switcher-label">Sucursal</span>
        ) : (
          <label className="mj-branch-switcher-label" htmlFor={id}>
            Sucursal
          </label>
        )}
        <span className="mj-branch-switcher-value">{value}</span>
      </span>
      {!single && (
        <select
          id={id}
          className="mj-branch-switcher-select"
          value={branchId ?? ''}
          onChange={(e) => setBranchId(Number(e.target.value))}
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      )}
      {!single && (
        <svg className="mj-branch-switcher-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M8 10l4 4 4-4" />
        </svg>
      )}
    </div>
  );
}
