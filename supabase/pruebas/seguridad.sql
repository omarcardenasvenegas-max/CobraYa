-- Pruebas de seguridad de la base de datos. Se corren como usuario sin privilegios ("authenticated"/"anon").
-- Uso local: ver scripts/probar-sql.sh. Cada bloque falla (raise) si algo no se cumple.
\set ON_ERROR_STOP 1
insert into auth.users values ('00000000-0000-4000-8000-00000000000a', '+59171111111'), ('00000000-0000-4000-8000-00000000000b', '+59172222222');

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
select registrar_negocio('10000000-0000-4000-8000-000000000001', 'Tienda A', 'Tienda');
-- Registrarse de nuevo devuelve el mismo negocio
do $$ begin if registrar_negocio(null, 'Otro', '') <> '10000000-0000-4000-8000-000000000001' then raise 'registro duplicado'; end if; end $$;
-- No puede subirse el plan a sí mismo
update negocios set plan = 'pro', nombre = 'Tienda A2' where true;
do $$ begin if (select plan from negocios) <> 'gratis' or (select nombre from negocios) <> 'Tienda A2' then raise 'plan modificable'; end if; end $$;
do $$ begin if (select celular from negocios) <> '71111111' then raise 'celular mal'; end if; end $$;
insert into qrs (id, negocio_id, banco, imagen_path, tipo, por_defecto) values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'BNB', '10000000-0000-4000-8000-000000000001/qr.jpg', 'fijo', true);
insert into clientes (id, negocio_id, nombre) values ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Ana');
insert into cobros (id, negocio_id, cliente_id, concepto, monto, canal, vencimiento, enlace) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'Polera', 10000, 'whatsapp', current_date + 5, 'ABCD2345');
insert into pagos (id, negocio_id, cobro_id, monto, fecha, medio, origen, estado) values
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 4000, current_date, 'efectivo', 'comerciante', 'confirmado');

-- Usuario B: no ve nada de A y no puede colgar datos de cobros ajenos
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000b', false);
select registrar_negocio('10000000-0000-4000-8000-000000000002', 'Taller B', 'Taller');
do $$ begin if (select count(*) from cobros) + (select count(*) from clientes) + (select count(*) from pagos) <> 0 then raise 'B ve datos de A'; end if; end $$;
do $$ begin
  begin
    insert into pagos (negocio_id, cobro_id, monto, fecha, medio, origen, estado) values ('10000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 1, current_date, 'qr', 'comerciante', 'confirmado');
    raise 'B pudo pagar cobro de A';
  exception when raise_exception then if sqlerrm = 'B pudo pagar cobro de A' then raise; end if;
  end;
  begin
    insert into clientes (id, negocio_id, nombre) values (gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'intruso');
    raise 'B pudo escribir en A';
  exception when insufficient_privilege then null;
  end;
end $$;
update cobros set monto = 1 where true;
delete from pagos where true;

-- Cliente anónimo en la página de pago
reset role; set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ declare r record; begin
  select * into r from pagina_pago('abcd2345');
  if r.saldo <> 6000 or r.estado <> 'abierto' or r.negocio <> 'Tienda A2' or r.qr_path is null then raise 'pagina_pago mal: %', r; end if;
end $$;
-- Imágenes: solo en la carpeta de un enlace válido de ese negocio
insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/x.jpg');
do $$ begin
  begin insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000001/cliente/basura.jpg'); raise 'subida sin enlace aceptada';
  exception when insufficient_privilege then null; end;
  begin insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000001/cliente/NOEXISTE/y.jpg'); raise 'subida con enlace falso aceptada';
  exception when insufficient_privilege then null; end;
  begin insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000002/cliente/ABCD2345/y.jpg'); raise 'subida a negocio ajeno aceptada';
  exception when insufficient_privilege then null; end;
end $$;
-- Más de 10 imágenes por enlace por día: rechazado
do $$ begin
  for i in 1..9 loop insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/r' || i || '.jpg'); end loop;
  begin insert into storage.objects (bucket_id, name) values ('comprobantes', '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/r10.jpg'); raise 'sin tope de imágenes';
  exception when insufficient_privilege then null; end;
end $$;
-- Monto mayor al saldo: se recorta al saldo
select subir_comprobante('ABCD2345', 999999, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/x.jpg');
do $$ begin
  begin perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000002/cliente/x.jpg'); raise 'ruta ajena aceptada';
  exception when raise_exception then if sqlerrm = 'ruta ajena aceptada' then raise; end if; end;
  begin perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/noexiste.jpg'); raise 'imagen inexistente aceptada';
  exception when raise_exception then if sqlerrm = 'imagen inexistente aceptada' then raise; end if; end;
  begin perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/x.jpg'); raise 'misma imagen dos veces';
  exception when raise_exception then if sqlerrm = 'misma imagen dos veces' then raise; end if; end;
  begin perform subir_comprobante('ABCD2345', 100, null); raise 'sin imagen aceptado';
  exception when raise_exception then if sqlerrm = 'sin imagen aceptado' then raise; end if; end;
  -- Hasta 3 esperando revisión
  perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/r1.jpg');
  perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/r2.jpg');
  begin perform subir_comprobante('ABCD2345', 100, '10000000-0000-4000-8000-000000000001/cliente/ABCD2345/r3.jpg'); raise 'sin tope por revisar';
  exception when raise_exception then if sqlerrm <> 'Hay comprobantes esperando revisión' then raise; end if; end;
  if (select estado from pagina_pago('ABCD2345')) <> 'por_confirmar' then raise 'no quedó por confirmar'; end if;
  if (select count(*) from pagina_pago('NOEXISTE')) <> 0 then raise 'enlace inexistente devuelve algo'; end if;
end $$;
do $$ begin if (select count(*) from cobros) + (select count(*) from pagos) + (select count(*) from negocios) <> 0 then raise 'anon lee datos'; end if; end $$;

-- A ve el comprobante del cliente, su monto es el saldo; el cobro de A sigue intacto
reset role; set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
do $$ begin
  if (select monto from cobros) <> 10000 then raise 'B modificó A'; end if;
  if (select count(*) from pagos) <> 4 then raise 'pagos de A: %', (select count(*) from pagos); end if;
  if (select monto from pagos where origen = 'cliente' and comprobante_path like '%/x.jpg') <> 6000 then raise 'monto del comprobante'; end if;
end $$;
-- Enlace reemplazado
update cobros set enlace = 'NUEVO234', enlaces_anteriores = '{ABCD2345}' where true;
do $$ begin if not (select reemplazado from pagina_pago('ABCD2345')) then raise 'reemplazado'; end if; end $$;
-- Borrados quedan registrados para los otros teléfonos
delete from recordatorios where true;
insert into clientes (id, negocio_id, nombre) values ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', 'Temporal');
delete from clientes where id = '30000000-0000-4000-8000-000000000009';
do $$ begin if (select count(*) from borrados where tabla = 'clientes') <> 1 then raise 'borrado no anotado'; end if; end $$;
-- Solicitud de plan: solo pendiente
insert into solicitudes_plan (negocio_id, plan, periodo) values ('10000000-0000-4000-8000-000000000001', 'basico', 'mensual');
reset role;
select 'TODAS LAS PRUEBAS DE SEGURIDAD PASARON' as resultado;

-- Activar plan: solo CobroYa (rol con privilegios) puede aprobar; la app no
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
do $$ begin
  begin perform aprobar_solicitud((select id from solicitudes_plan limit 1)); raise 'la app aprobó su plan';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ declare v date; begin
  v := aprobar_solicitud((select id from solicitudes_plan limit 1));
  if (select plan from negocios where id = '10000000-0000-4000-8000-000000000001') <> 'basico' or v <> current_date + interval '1 month' then raise 'aprobar mal'; end if;
  if (select count(*) from solicitudes_pendientes) <> 0 then raise 'sigue pendiente'; end if;
end $$;
select 'ACTIVAR PLAN OK' as resultado;

-- Eliminar la cuenta borra todo lo del negocio A y nada del negocio B
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
select eliminar_cuenta();
reset role;
do $$ begin
  if exists (select 1 from negocios where id = '10000000-0000-4000-8000-000000000001') then raise 'negocio A sigue'; end if;
  if exists (select 1 from auth.users where id = '00000000-0000-4000-8000-00000000000a') then raise 'usuario A sigue'; end if;
  if (select count(*) from pagos) + (select count(*) from cobros) + (select count(*) from clientes) <> 0 then raise 'quedaron datos de A'; end if;
  if not exists (select 1 from negocios where id = '10000000-0000-4000-8000-000000000002') then raise 'se borró B'; end if;
end $$;
select 'ELIMINAR CUENTA OK' as resultado;
