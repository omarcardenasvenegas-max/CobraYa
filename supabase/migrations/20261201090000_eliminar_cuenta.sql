-- Google Play exige que quien crea una cuenta pueda eliminarla desde la app (y pedirlo desde la web).
-- La app borra primero las imágenes del negocio (Storage no permite borrarlas desde SQL) y luego llama a esta función.

-- Para poder listar y borrar sus propias imágenes de QR y logo.
create policy "negocio lista sus imagenes" on storage.objects for select to authenticated
  using (bucket_id in ('qrs','logos') and (storage.foldername(name))[1] = mi_negocio()::text);

create or replace function eliminar_cuenta() returns void
language plpgsql security definer set search_path = public as $$
declare v_neg uuid := mi_negocio(); v_rol text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  select rol into v_rol from usuarios where id = auth.uid();
  if v_neg is not null and v_rol = 'dueno' then
    delete from pagos where negocio_id = v_neg;    -- pagos tiene "on delete restrict" hacia cobros
    delete from negocios where id = v_neg;         -- en cascada: usuarios, QR, clientes, artículos, cobros, cuotas...
    delete from borrados where negocio_id = v_neg;
  end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function eliminar_cuenta() from public, anon;
grant execute on function eliminar_cuenta() to authenticated;
