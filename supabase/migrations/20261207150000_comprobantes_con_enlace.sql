-- Comprobantes de la página de pago: solo con un enlace de pago válido (revisión de seguridad 2026-12-06).
-- Antes bastaba conocer el id del negocio (lo muestra cualquier enlace) para subir archivos sin límite a su
-- carpeta, y 5 comprobantes falsos bloqueaban al cliente real por 24 horas con cualquier monto.
-- Ahora:
--  * la imagen va en <negocio_id>/cliente/<ENLACE>/<archivo> y solo se acepta si ese enlace es de un cobro
--    abierto de ese negocio, con un máximo de 10 imágenes por enlace por día;
--  * subir_comprobante exige esa ruta y que la imagen exista, no acepta montos mayores al saldo ni cobros ya
--    pagados, y limita a 3 los comprobantes esperando revisión (el negocio libera espacio al confirmar o
--    rechazar), además de 10 por día.

-- ¿Se puede subir una imagen para este enlace? (lo usa la regla de Storage; anon no lee las tablas)
create or replace function puede_subir_comprobante(p_negocio text, p_codigo text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_codigo is not null
    and exists (
      select 1 from cobros c
      where c.enlace = p_codigo and c.negocio_id::text = p_negocio and not c.anulado
        and c.monto > coalesce((select sum(p.monto) from pagos p where p.cobro_id = c.id and p.estado = 'confirmado'), 0))
    and (select count(*) from storage.objects o
         where o.bucket_id = 'comprobantes' and o.name like p_negocio || '/cliente/' || p_codigo || '/%'
           and o.created_at > now() - interval '1 day') < 10
$$;
revoke all on function puede_subir_comprobante(text, text) from public;
grant execute on function puede_subir_comprobante(text, text) to anon, authenticated;

alter policy "cliente sube comprobante" on storage.objects
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[2] = 'cliente'
              and array_length(storage.foldername(name), 1) = 3
              and public.puede_subir_comprobante((storage.foldername(name))[1], (storage.foldername(name))[3]));

create or replace function subir_comprobante(p_codigo text, p_monto bigint, p_comprobante_path text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cobro uuid; v_neg uuid; v_saldo bigint; v_id uuid; v_codigo text := upper(p_codigo);
begin
  select id, negocio_id into v_cobro, v_neg from cobros where enlace = v_codigo and not anulado;
  if v_cobro is null then raise exception 'Enlace no válido'; end if;
  if p_comprobante_path is null
     or p_comprobante_path not like v_neg::text || '/cliente/' || v_codigo || '/%'
     or position('/' in substr(p_comprobante_path, length(v_neg::text || '/cliente/' || v_codigo || '/') + 1)) > 0
     or not exists (select 1 from storage.objects where bucket_id = 'comprobantes' and name = p_comprobante_path) then
    raise exception 'Comprobante no válido';
  end if;
  if exists (select 1 from pagos where comprobante_path = p_comprobante_path) then
    raise exception 'Comprobante no válido';
  end if;
  if (select count(*) from pagos where cobro_id = v_cobro and origen = 'cliente' and estado = 'por_confirmar') >= 3 then
    raise exception 'Hay comprobantes esperando revisión';
  end if;
  if (select count(*) from pagos where cobro_id = v_cobro and origen = 'cliente' and registrado > now() - interval '1 day') >= 10 then
    raise exception 'Demasiados comprobantes hoy';
  end if;
  select greatest(0, c.monto - coalesce(sum(p.monto) filter (where p.estado = 'confirmado'), 0)) into v_saldo
  from cobros c left join pagos p on p.cobro_id = c.id where c.id = v_cobro group by c.monto;
  if v_saldo <= 0 then raise exception 'Cobro ya pagado'; end if;
  insert into pagos (negocio_id, cobro_id, monto, fecha, medio, comprobante_path, origen, estado)
  values (v_neg, v_cobro, case when coalesce(p_monto, 0) > 0 then least(p_monto, v_saldo) else v_saldo end,
          (now() at time zone 'America/La_Paz')::date, 'qr', p_comprobante_path, 'cliente', 'por_confirmar')
  returning id into v_id;
  return v_id;
end $$;
grant execute on function subir_comprobante(text, bigint, text) to anon, authenticated;

-- negocio_existe ya no se usa en la regla de Storage; anon no necesita llamarla.
revoke execute on function negocio_existe(text) from anon;
