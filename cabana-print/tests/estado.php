<?php
$db=new PDO('sqlite:'.getenv('DB_DATABASE'));
$check=$argv[1]??'';
if($check==='status') { echo $db->query('SELECT status FROM online_print_jobs ORDER BY id DESC LIMIT 1')->fetchColumn(); return; }
if($check!=='add' || !str_contains(strtolower(realpath(getenv('DB_DATABASE'))),strtolower(DIRECTORY_SEPARATOR.'cabana-print'.DIRECTORY_SEPARATOR.'build'.DIRECTORY_SEPARATOR))) exit(1);
$db->setAttribute(PDO::ATTR_ERRMODE,PDO::ERRMODE_EXCEPTION);
$db->exec("INSERT INTO sales (register_session_id,payment_method,total_cents,received_cents,change_cents,created_at,updated_at) SELECT id,'cash',9500,10000,500,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM register_sessions LIMIT 1");
$id=$db->lastInsertId();
$db->exec("INSERT INTO sale_lines (sale_id,product_id,sku,name,units,unit_price_cents,subtotal_cents) SELECT $id,id,'000123','Prueba ficticia',1,9500,9500 FROM products LIMIT 1");
$db->exec("INSERT INTO online_print_jobs (sale_id,register_id,kind,status,created_at,updated_at) SELECT $id,id,'sale_original','pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM registers LIMIT 1");
echo 'ok';
