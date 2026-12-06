-- Ajustes tras revisar el proyecto con el asesor de seguridad de Supabase.

-- 1) El cliente de la página de pago es anónimo y no puede leer "negocios" (RLS), así que la política que
--    comprobaba que el negocio existe nunca se cumplía. Se comprueba con una función que solo responde sí o no.
create or replace function negocio_existe(p_id text) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from negocios where id::text = p_id) $$;
revoke all on function negocio_existe(text) from public;
grant execute on function negocio_existe(text) to anon, authenticated;

alter policy "cliente sube comprobante" on storage.objects
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[2] = 'cliente'
              and public.negocio_existe((storage.foldername(name))[1]));

-- 2) Las funciones de los triggers no se llaman desde la API.
alter function tocar() set search_path = public;
alter function proteger_plan() set search_path = public;
revoke all on function tocar() from public, anon, authenticated;
revoke all on function proteger_plan() from public, anon, authenticated;
revoke all on function anotar_borrado() from public, anon, authenticated;
revoke all on function mismo_negocio_que_cobro() from public, anon, authenticated;

-- 3) mi_negocio() queda ejecutable por anon a propósito: las políticas la evalúan también para anónimos
--    (devuelve null, así que no ven nada) y quitarla haría fallar la consulta en vez de devolver vacío.

-- 4) pagina_pago y subir_comprobante SÍ son públicas a propósito (página de pago sin registro).
revoke all on function pagina_pago(text) from public;
revoke all on function subir_comprobante(text, bigint, text) from public;
grant execute on function pagina_pago(text) to anon, authenticated;
grant execute on function subir_comprobante(text, bigint, text) to anon, authenticated;
