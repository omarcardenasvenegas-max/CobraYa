-- Activar el plan pagado (después de la prueba de 14 días).
-- El comerciante paga con el QR de CobroYa y sube el comprobante desde la app (queda en solicitudes_plan).
-- CobroYa revisa el pago en su banco y, desde el editor SQL de Supabase, ejecuta:
--   select * from solicitudes_pendientes;            -- lista con negocio, celular, plan y comprobante
--   select aprobar_solicitud('<id>');                -- activa el plan por 1 mes o 1 año
--   select rechazar_solicitud('<id>');               -- si el pago no llegó
-- La app recibe el plan nuevo en su siguiente sincronización (como máximo 1 minuto con la app abierta).

create or replace view solicitudes_pendientes with (security_invoker = true) as
  select s.id, s.creado, n.nombre as negocio, n.celular, s.plan, s.periodo, s.comprobante_path, n.plan as plan_actual, n.plan_vence
  from solicitudes_plan s join negocios n on n.id = s.negocio_id
  where s.estado = 'pendiente'
  order by s.creado;
revoke all on solicitudes_pendientes from anon, authenticated;

create or replace function aprobar_solicitud(p_id uuid) returns date
language plpgsql set search_path = public as $$
declare s solicitudes_plan; v_vence date; v_desde date;
begin
  select * into s from solicitudes_plan where id = p_id and estado = 'pendiente' for update;
  if s.id is null then raise exception 'Solicitud no encontrada o ya resuelta'; end if;
  -- Si ya tenía ese plan vigente, el nuevo período se suma al final.
  select case when plan = s.plan and plan_vence >= current_date then plan_vence else current_date end into v_desde from negocios where id = s.negocio_id;
  v_vence := v_desde + case when s.periodo = 'anual' then interval '1 year' else interval '1 month' end;
  update negocios set plan = s.plan, plan_vence = v_vence where id = s.negocio_id;
  update solicitudes_plan set estado = 'aprobada' where id = p_id;
  return v_vence;
end $$;

create or replace function rechazar_solicitud(p_id uuid) returns void
language plpgsql set search_path = public as $$
begin
  update solicitudes_plan set estado = 'rechazada' where id = p_id and estado = 'pendiente';
  if not found then raise exception 'Solicitud no encontrada o ya resuelta'; end if;
end $$;

revoke all on function aprobar_solicitud(uuid) from public, anon, authenticated;
revoke all on function rechazar_solicitud(uuid) from public, anon, authenticated;
