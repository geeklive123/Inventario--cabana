"""Prueba de caja y ventas ficticias, únicamente contra SQLite temporal local."""
import argparse
import http.cookiejar
import json
from pathlib import Path
import sys
import urllib.error
import urllib.request
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=8085)
parser.add_argument('--execute', action='store_true', help='Autoriza registrar ventas y cerrar la sesión ficticia creada por esta ejecución.')
args = parser.parse_args()
if not args.execute or not 1024 <= args.port <= 65535:
    raise SystemExit('Indique --execute y un puerto local válido; no se ejecutó ninguna operación.')
origin=f'http://127.0.0.1:{args.port}'
password=(Path(__file__).resolve().parents[1]/'runtime/sqlite-temporal/clave-demo.txt').read_text(encoding='utf8')
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
token=None; session_id=None; stage='verificar destino'

def request(method,path,data=None,key=None):
    headers={'Accept':'application/json'}
    if token: headers['X-CSRF-TOKEN']=token
    if key: headers['Idempotency-Key']=key
    body=None if data is None else json.dumps(data,separators=(',',':')).encode()
    if body is not None: headers['Content-Type']='application/json'
    req=urllib.request.Request(origin+path,data=body,headers=headers,method=method)
    with opener.open(req,timeout=15) as response:
        raw=response.read()
        return (json.loads(raw) if raw else None), response.headers

def idem(): return str(uuid.uuid4())

try:
    health,_=request('GET','/api/sqlite-temporal-health')
    assert health == {'service':'mundo-juguete','environment':'sqlite-temporal','database':'sqlite','ok':True}
    stage='iniciar sesión ficticia'
    token=request('GET','/api/csrf')[0]['csrf_token']
    logged,_=request('POST','/api/login',{'email':'cajera2.demo@example.test','password':password})
    assert logged['user']['role']=='cashier'
    token=request('GET','/api/csrf')[0]['csrf_token']
    branches=request('GET','/api/branches')[0]
    assert len(branches)==1 and branches[0]['name']=='DEMO - Sucursal de prueba'
    branch=branches[0]['id']
    registers=request('GET',f'/api/registers?branch_id={branch}')[0]
    assert len([r for r in registers if r['name'].startswith('DEMO - Caja ')])==6
    assert all(r['my_session_id'] is None for r in registers)
    box=next(r for r in registers if r['name']=='DEMO - Caja 5')
    assert not box['is_open']
    stage='consultar SKU y cotizaciones'
    controlled=request('GET',f'/api/products?branch_id={branch}&sku=DEMO-001')[0]
    unlimited=request('GET',f'/api/products?branch_id={branch}&sku=DEMO-002')[0]
    assert controlled['sku']=='DEMO-001' and controlled['stock_mode']=='controlled' and controlled['stock_units']>=3
    assert unlimited['stock_mode']=='unlimited' and unlimited['stock_units'] is None
    try:
        request('GET',f'/api/products?branch_id={branch}&sku=demo-001')
        raise AssertionError('El SKU no se comparó exactamente.')
    except urllib.error.HTTPError as exc:
        assert exc.code==404
    for quantity in (1,2,3):
        quote=request('POST','/api/quotes',{'branch_id':branch,'items':[{'sku':'DEMO-001','presentation':'unit','quantity':quantity}]})[0]
        unit=controlled['retail_cents'] if quantity<3 else controlled['wholesale_cents']
        assert quote['total_cents']==unit*quantity
    stage='abrir caja ficticia'
    session_id=request('POST','/api/register-sessions',{'register_id':box['id'],'opening_cents':1000},idem())[0]['session_id']
    stage='vender y reintentar con la misma clave'
    total=controlled['wholesale_cents']*3
    sale={'session_id':session_id,'payment_method':'cash','received_cents':total+600,'items':[{'sku':'DEMO-001','presentation':'unit','quantity':3}]}
    key=idem(); first,headers=request('POST','/api/sales',sale,key)
    replay,replay_headers=request('POST','/api/sales',sale,key)
    assert first==replay and first['total_cents']==total and first['change_cents']==600
    assert replay_headers.get('Idempotent-Replay')=='true'
    sold=request('GET',f'/api/products?branch_id={branch}&sku=DEMO-001')[0]
    assert sold['stock_units']==controlled['stock_units']-3
    unlimited_sale={'session_id':session_id,'payment_method':'cash','received_cents':unlimited['retail_cents'],'items':[{'sku':'DEMO-002','presentation':'unit','quantity':1}]}
    other=request('POST','/api/sales',unlimited_sale,idem())[0]
    assert other['total_cents']==unlimited['retail_cents']
    assert request('GET',f'/api/products?branch_id={branch}&sku=DEMO-002')[0]['stock_units'] is None
    stage='ingresos, egresos y cierre'
    request('POST',f'/api/register-sessions/{session_id}/movements',{'type':'in','amount_cents':500,'reason':'Ingreso ficticio de prueba'},idem())
    request('POST',f'/api/register-sessions/{session_id}/movements',{'type':'out','amount_cents':200,'reason':'Egreso ficticio de prueba'},idem())
    expected=1000+total+unlimited['retail_cents']+500-200
    closed=request('POST',f'/api/register-sessions/{session_id}/close',{'counted_cents':expected-50},idem())[0]
    assert closed['expected_cash_cents']==expected and closed['difference_cents']==-50
    print('Correcto: caja 5 ficticia, SKU exacto, precios 1/2/3, efectivo y cambio, reintento, stock controlado e ilimitado, movimientos y cierre individual.')
except Exception as exc:
    print(f'Falló la etapa: {stage} ({type(exc).__name__}).',file=sys.stderr)
    if session_id is not None:
        print(f'La sesión ficticia {session_id} podría permanecer abierta; revisar antes de repetir.',file=sys.stderr)
    raise SystemExit(1)
