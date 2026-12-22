import { useEffect, useState } from 'react';
import { apiRequest, listAdminBranches, listAdminRegisters } from '../api/client';
import { useAdminBranch } from '../hooks/adminBranch';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { RefreshIcon } from '../components/Icons';
import type { AdminRegister, Branch } from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
type Device={id:number; name:string; register_id:number; last_seen_at:string|null; revoked_at:string|null};
type Job={id:number; sale_id:number; kind:string; status:string; register_id:number; updated_at:string};
const JOB_STATUS: Record<string, [string, string]> = {
  pending: ['Pendiente', 'neutral'],
  claimed: ['Tomado por el equipo', 'info'],
  dispatching: ['Enviando', 'info'],
  spooled: ['En cola de la impresora', 'success'],
  uncertain: ['Incierto', 'warning'],
};

export function AdminPrintScreen() {
 const [branches,B]=useState<Branch[]>([]),[registers,R]=useState<AdminRegister[]>([]),[devices,D]=useState<Device[]>([]),[jobs,J]=useState<Job[]>([]);
 const [pickedBranch,SB]=useState(''),[pickedRegister,SR]=useState(''),[name,N]=useState(''),[password,P]=useState(''),[reason,RE]=useState(''),[credential,C]=useState(''),[message,M]=useState('');
 // Manda la sucursal del menú. Con una sola sucursal o una sola caja no hay nada que elegir: se usa esa.
 const menuBranchId=useAdminBranch()?.branchId??null;
 const fixedBranch=branches.find(b=>b.id===menuBranchId)??(branches.length===1?branches[0]:null);
 const branch=fixedBranch?String(fixedBranch.id):pickedBranch;
 const register=registers.length===1?String(registers[0].id):registers.some(r=>String(r.id)===pickedRegister)?pickedRegister:'';
 async function refresh(){ const [d,j]=await Promise.all([apiRequest<Device[]>('/api/admin/print-devices'),apiRequest<Job[]>('/api/admin/print-jobs')]); D(d);J(j); }
 useEffect(()=>{listAdminBranches().then(B).catch(()=>M('No se pudieron cargar sucursales.'));refresh().catch(()=>M('No se pudieron cargar dispositivos.'));},[]);
 useEffect(()=>{R([]);if(!branch) return;let live=true;listAdminRegisters(Number(branch)).then(list=>{if(live) R(list);}).catch(()=>{if(live) M('No se pudieron cargar cajas.');});return()=>{live=false;};},[branch]);
 async function provision(){try{const x=await apiRequest<{credential:string}>('/api/admin/print-devices',{method:'POST',body:{register_id:Number(register),name,current_password:password}});C(x.credential);P('');M('Credencial de una sola visualización.');await refresh();}catch{M('No se pudo vincular el dispositivo.');}}
 async function action(id:number,action:'revoke'|'rotate'){if(!confirm('¿Confirmar esta acción?')) return;try{const x=await apiRequest<{credential?:string}>(`/api/admin/print-devices/${id}/${action}`,{method:'POST',body:{current_password:password}});C(x.credential??'');P('');M('Operación completada.');await refresh();}catch{M('No se pudo completar.');}}
 async function reprint(job:Job){if(!confirm(`¿Reimprimir venta ${job.sale_id}?`))return;const slot=`cabana-print-${job.id}`;let key=localStorage.getItem(slot);if(!key){key=crypto.randomUUID();localStorage.setItem(slot,key);}try{await apiRequest(`/api/admin/print-jobs/${job.id}/reprints`,{method:'POST',idempotencyKey:key,body:{current_password:password,reason}});localStorage.removeItem(slot);P('');RE('');M('Reimpresión registrada.');await refresh();}catch{M('Resultado no confirmado. Reintente con el mismo motivo.');}}
  return (
    <section className="mj-page mj-print">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Cabana Print</h1>
          <p className="mj-page-subtitle">
            Equipos que imprimen las ventas. Que la impresora acepte un trabajo no confirma que haya salido el papel: revisa los inciertos antes de reimprimir.
          </p>
        </div>
        <div className="mj-page-actions">
          <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn" onClick={()=>refresh().catch(()=>M('No se pudo actualizar.'))}>
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <FeedbackBanner kind={/^(No se|Resultado)/.test(message) ? 'error' : 'success'} message={message || null} onDismiss={()=>M('')} />

      {credential && (
        <div className="mj-card mj-print-credential" role="alert">
          <div>
            <strong>Credencial de una sola visualización</strong>
            <p>Cópiala ahora en el equipo. No se vuelve a mostrar.</p>
            <code>{credential}</code>
          </div>
          <button type="button" className="mj-btn mj-btn-secondary mj-btn-sm" onClick={()=>C('')}>Ocultar</button>
        </div>
      )}

      <div className="mj-card">
        <h2 className="mj-card-title">Vincular un equipo</h2>
        <form className="mj-print-form" onSubmit={e=>{e.preventDefault(); if(name&&register&&password) void provision();}} noValidate>
          {branches.length>1&&!fixedBranch&&<div className="mj-field">
            <label className="mj-label" htmlFor="print-branch">Sucursal</label>
            <select id="print-branch" className="mj-select" value={branch} onChange={e=>{SB(e.target.value);SR('');}}>
              <option value="">Seleccione</option>
              {branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>}
          <div className="mj-field">
            <label className="mj-label" htmlFor="print-register">{branches.length>1&&fixedBranch?`Caja de ${fixedBranch.name}`:'Caja'}</label>
            <select id="print-register" className="mj-select" value={register} onChange={e=>SR(e.target.value)}>
              <option value="">Seleccione</option>
              {registers.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="print-name">Equipo</label>
            <input id="print-name" className="mj-input" placeholder="Ej. PC de caja 1" value={name} maxLength={100} onChange={e=>N(e.target.value)} />
          </div>
          <div className="mj-field">
            <label className="mj-label" htmlFor="print-password">Contraseña de administrador</label>
            <input id="print-password" className="mj-input" type="password" autoComplete="current-password" value={password} onChange={e=>P(e.target.value)} />
          </div>
          <button type="submit" className="mj-btn mj-btn-primary" disabled={!name||!register||!password}>Vincular</button>
        </form>
        <p className="mj-print-hint">La contraseña también se pide para rotar, revocar y reimprimir.</p>
      </div>

      <div className="mj-card">
        <h2 className="mj-card-title">Dispositivos</h2>
        {devices.length === 0 ? (
          <div className="mj-empty-state"><h3>Sin equipos vinculados</h3><p>Vincula la primera PC de caja con el formulario de arriba.</p></div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-stack-table">
              <thead><tr><th>Equipo</th><th>Caja</th><th>Última conexión</th><th>Estado</th><th style={{textAlign:'right'}}>Acciones</th></tr></thead>
              <tbody>
                {devices.map(d=>(
                  <tr key={d.id}>
                    <td className="is-stack-title"><strong>{d.name}</strong></td>
                    <td data-label="Caja">#{d.register_id}</td>
                    <td data-label="Última conexión">{formatServerDateTime(d.last_seen_at,'Sin conexión')}</td>
                    <td data-label="Estado"><span className={`mj-badge mj-badge-${d.revoked_at?'neutral':'success'}`}>{d.revoked_at?'Revocado':'Habilitado'}</span></td>
                    <td className="is-stack-actions">
                      <div className="mj-row-actions">
                        <button type="button" className="mj-btn mj-btn-secondary mj-btn-sm" disabled={!!d.revoked_at||!password} onClick={()=>action(d.id,'rotate')}>Rotar</button>
                        <button type="button" className="mj-btn mj-btn-ghost mj-btn-sm mj-print-revoke" disabled={!!d.revoked_at||!password} onClick={()=>action(d.id,'revoke')}>Revocar</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mj-card">
        <h2 className="mj-card-title">Trabajos de impresión</h2>
        <div className="mj-field mj-print-reason">
          <label className="mj-label" htmlFor="print-reason">Motivo de reimpresión</label>
          <input id="print-reason" className="mj-input" placeholder="Ej. El ticket salió cortado" value={reason} maxLength={255} onChange={e=>RE(e.target.value)} />
        </div>
        {jobs.length === 0 ? (
          <div className="mj-empty-state"><h3>Sin trabajos todavía</h3><p>Aquí aparecen las ventas enviadas a imprimir.</p></div>
        ) : (
          <div className="mj-table-wrap">
            <table className="mj-table mj-stack-table">
              <thead><tr><th>Venta</th><th>Caja</th><th>Tipo</th><th>Estado</th><th>Fecha</th><th style={{textAlign:'right'}}>Acción</th></tr></thead>
              <tbody>
                {jobs.map(j=>{
                  const [label,tone]=JOB_STATUS[j.status]??[j.status,'neutral'];
                  return (
                    <tr key={j.id}>
                      <td className="is-stack-title"><strong>Venta #{j.sale_id}</strong></td>
                      <td data-label="Caja">#{j.register_id}</td>
                      <td data-label="Tipo">{j.kind==='sale_original'?'Original':'Reimpresión'}</td>
                      <td data-label="Estado"><span className={`mj-badge mj-badge-${tone}`}>{label}</span></td>
                      <td data-label="Fecha">{formatServerDateTime(j.updated_at)}</td>
                      <td className="is-stack-actions">
                        {j.kind==='sale_original'&&(
                          <div className="mj-row-actions">
                            <button type="button" className="mj-btn mj-btn-secondary mj-btn-sm" disabled={reason.trim().length<5||!password||!['spooled','uncertain'].includes(j.status)} onClick={()=>reprint(j)}>Reimprimir</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
