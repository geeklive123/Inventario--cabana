import { useEffect, useRef } from 'react';
import type { AdminBranchScope } from './adminBranch';
import { confirmNavigation } from '../utils/navigationGuard';

/**
 * Lleva a lo que anuncia un aviso del celular, en la sucursal donde ocurrió. Con la app abierta llega
 * como mensaje del service worker; con la app cerrada, en la dirección (`/?aviso=…&sucursal=…`).
 */
export function useAlertOpener(
  scope: AdminBranchScope | null,
  onOpen: ((path: string, branchId: number | null) => void) | undefined,
): void {
  const latest = useRef({ scope, onOpen });
  latest.current = { scope, onOpen };
  const ready = scope === null || !scope.loading;

  useEffect(() => {
    if (!ready) return;

    function open(path: string, branch: number | null) {
      const { scope: current, onOpen: go } = latest.current;
      // Los avisos son de administración; a otra persona en este equipo no se le cambia la pantalla.
      if (!current || !go || !path || !confirmNavigation()) return;
      const assigned = branch !== null && current.branches.some((b) => b.id === branch);
      if (assigned && branch !== current.branchId) current.setBranchId(branch);
      go(path, assigned ? branch : current.branchId);
    }

    const params = new URLSearchParams(window.location.search);
    const pending = params.get('aviso');
    if (pending !== null) {
      const branch = Number(params.get('sucursal'));
      params.delete('aviso');
      params.delete('sucursal');
      const rest = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
      open(pending, Number.isInteger(branch) && branch > 0 ? branch : null);
    }

    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; path?: unknown; branch?: unknown } | null;
      if (data?.type !== 'open-alert' || typeof data.path !== 'string') return;
      open(data.path, typeof data.branch === 'number' ? data.branch : null);
    };
    worker?.addEventListener('message', onMessage);
    return () => worker?.removeEventListener('message', onMessage);
  }, [ready]);
}
