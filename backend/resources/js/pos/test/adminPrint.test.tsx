import { render,screen,fireEvent,waitFor } from '@testing-library/react';
import { beforeEach,expect,it,vi } from 'vitest';
import { AdminPrintScreen } from '../screens/AdminPrintScreen';
import { apiRequest,listAdminBranches,listAdminRegisters } from '../api/client';
vi.mock('../api/client',()=>({ apiRequest:vi.fn(),listAdminBranches:vi.fn(),listAdminRegisters:vi.fn() }));
beforeEach(()=>{vi.clearAllMocks();vi.mocked(listAdminBranches).mockResolvedValue([{id:1,name:'Sucursal'}] as never);vi.mocked(listAdminRegisters).mockResolvedValue([{id:2,name:'Caja'}] as never);vi.mocked(apiRequest).mockImplementation(async (path)=>path==='/api/admin/print-devices' ? [{id:3,name:'PC',register_id:2,last_seen_at:null,revoked_at:null}] : []);});
it('permite elegir caja y exige credencial administrativa para vincular',async()=>{
 render(<AdminPrintScreen/>); await screen.findByText('PC');
 fireEvent.change(screen.getByLabelText('Sucursal'),{target:{value:'1'}});await screen.findByRole('option',{name:'Caja'});
 fireEvent.change(screen.getByLabelText('Caja'),{target:{value:'2'}});fireEvent.change(screen.getByLabelText('Equipo'),{target:{value:'PC nueva'}});
 expect(screen.getByRole('button',{name:'Vincular'})).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Contraseña de administrador'),{target:{value:'ficticia'}});
 vi.mocked(apiRequest).mockImplementation(async (path,options)=>options?.method==='POST'?{credential:'credencial-ficticia'}:path==='/api/admin/print-devices'?[{id:3,name:'PC',register_id:2,last_seen_at:null,revoked_at:null}]:[]);
 fireEvent.click(screen.getByRole('button',{name:'Vincular'}));
 await waitFor(()=>expect(apiRequest).toHaveBeenCalledWith('/api/admin/print-devices',expect.objectContaining({method:'POST',body:{register_id:2,name:'PC nueva',current_password:'ficticia'}})));
 expect(await screen.findByText('credencial-ficticia')).toBeInTheDocument();
});
