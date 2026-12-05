-- CobroYa · base de datos en Supabase (PostgreSQL).
-- El servidor guarda todos los datos de cada negocio. El teléfono guarda una copia de lo reciente
-- (cobros abiertos y lo cerrado en los últimos 60 días) y sube sus cambios cuando hay internet.
-- Replica el modelo de src/lib/types.ts; la traducción fila <-> objeto está en src/lib/sync.ts.
-- Montos en centavos (bigint). Cada negocio solo ve sus datos (Row Level Security).

create extension if not exists pgcrypto;

create type plan_id as enum ('gratis','basico','pro');
create type canal as enum ('whatsapp','marketplace','tienda','otro');
create type medio_pago as enum ('qr','efectivo','transferencia');
create type origen_pago as enum ('cliente','comerciante');
create type estado_pago as enum ('por_confirmar','confirmado','rechazado');
create type tipo_recordatorio as enum ('antes','dia','vencido');

create table negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  rubro text not null default '',
  logo_path text,
  celular text not null,
  plan plan_id not null default 'gratis',
  plan_vence date,                         -- lo pone CobroYa al verificar el pago de la suscripción
  fecha_alta date not null default current_date,
  config_recordatorios jsonb not null default '{}'::jsonb,
  actualizado timestamptz not null default now()
);

create table usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  negocio_id uuid not null references negocios(id) on delete cascade,
  celular text not null,
  nombre text not null default '',
  rol text not null default 'dueno' check (rol in ('dueno','ayudante')),
  actualizado timestamptz not null default now()
);
create index on usuarios (negocio_id);

create table qrs (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  banco text not null,
  imagen_path text,
  tipo text not null default 'fijo' check (tipo in ('fijo','por_monto')),
  activo boolean not null default true,
  por_defecto boolean not null default false,
  actualizado timestamptz not null default now()
);

create table clientes (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  nombre text not null,
  celular text not null default '',
  notas text not null default '',
  creado date not null default current_date,
  actualizado timestamptz not null default now()
);

create table articulos (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  nombre text not null,
  categoria text not null default 'otros' check (categoria in ('salud','limpieza','comida','ropa','otros')),
  precio bigint not null check (precio > 0),
  creado date not null default current_date,
  archivado boolean not null default false,  -- borrado del catálogo pero usado en ventas
  actualizado timestamptz not null default now()
);

create table cobros (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  cliente_id uuid not null references clientes(id),
  concepto text not null,
  monto bigint not null check (monto > 0),
  canal canal not null,
  fecha_emision date not null default current_date,
  vencimiento date not null,
  enlace text not null unique,           -- código corto de cobroya.bo/p/CODIGO
  enlaces_anteriores text[] not null default '{}',
  anulado boolean not null default false,
  qr_id uuid references qrs(id) on delete set null,
  notas text not null default '',
  items jsonb,                           -- artículos vendidos: [{articuloId, cantidad, precio}]
  actualizado timestamptz not null default now()
);
create index on cobros (negocio_id, vencimiento);
create index on cobros using gin (enlaces_anteriores);

-- Las tablas hijas llevan negocio_id para que la seguridad y la descarga de cambios sean simples y rápidas.
create table cuotas (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  cobro_id uuid not null references cobros(id) on delete cascade,
  numero int not null,                    -- 0 = anticipo
  monto bigint not null,
  vencimiento date not null,
  actualizado timestamptz not null default now()
);
create index on cuotas (cobro_id);

create table pagos (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references negocios(id) on delete cascade,
  cobro_id uuid not null references cobros(id) on delete restrict,
  monto bigint not null check (monto > 0),
  fecha date not null,
  medio medio_pago not null,
  comprobante_path text,
  nro_transaccion text,
  origen origen_pago not null,
  estado estado_pago not null,
  motivo_rechazo text,
  registrado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create index on pagos (cobro_id);

create table recordatorios (
  id uuid primary key,
  negocio_id uuid not null references negocios(id) on delete cascade,
  cobro_id uuid not null references cobros(id) on delete cascade,
  tipo tipo_recordatorio not null,
  fecha_programada date not null,
  fecha_envio timestamptz,
  actualizado timestamptz not null default now()
);
create index on recordatorios (cobro_id);

-- Pedidos de cambio de plan pagados con el QR de CobroYa. CobroYa los verifica y actualiza negocios.plan.
create table solicitudes_plan (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references negocios(id) on delete cascade,
  plan plan_id not null,
  periodo text not null check (periodo in ('mensual','anual')),
  comprobante_path text,
  fecha date not null default current_date,
  estado text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada')),
  creado timestamptz not null default now()
);

-- Registro de borrados, para que los otros teléfonos del negocio también los quiten.
create table borrados (
  negocio_id uuid not null,
  tabla text not null,
  id uuid not null,
  borrado timestamptz not null default now(),
  primary key (tabla, id)
);
create index on borrados (negocio_id, borrado);

-- ---------- Marca de tiempo de cada cambio (para descargar solo lo nuevo) ----------
create or replace function tocar() returns trigger language plpgsql as $$
begin new.actualizado := clock_timestamp(); return new; end $$;

create or replace function anotar_borrado() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into borrados (negocio_id, tabla, id) values (old.negocio_id, tg_table_name, old.id)
  on conflict (tabla, id) do update set borrado = now();
  return old;
end $$;

do $$
declare t text;
begin
  foreach t in array array['negocios','usuarios','qrs','clientes','articulos','cobros','cuotas','pagos','recordatorios'] loop
    execute format('create trigger tocar before insert or update on %I for each row execute function tocar()', t);
    execute format('create index on %I (actualizado)', t);
  end loop;
  foreach t in array array['qrs','clientes','articulos','cobros','cuotas','pagos','recordatorios'] loop
    execute format('create trigger anotar_borrado after delete on %I for each row execute function anotar_borrado()', t);
  end loop;
end $$;

-- ---------- Seguridad: cada negocio solo ve lo suyo ----------
create or replace function mi_negocio() returns uuid
language sql stable security definer set search_path = public as
$$ select negocio_id from usuarios where id = auth.uid() $$;

-- El plan, su vencimiento y la fecha de alta (prueba de 14 días) solo los cambia CobroYa, nunca la app.
create or replace function proteger_plan() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.plan := 'gratis'; new.plan_vence := null; new.fecha_alta := current_date;
    else
      new.plan := old.plan; new.plan_vence := old.plan_vence; new.fecha_alta := old.fecha_alta;
    end if;
  end if;
  return new;
end $$;
create trigger proteger_plan before insert or update on negocios for each row execute function proteger_plan();

-- Un pago, una cuota o un recordatorio solo puede colgar de un cobro del mismo negocio.
create or replace function mismo_negocio_que_cobro() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from cobros c where c.id = new.cobro_id and c.negocio_id = new.negocio_id) then
    raise exception 'El cobro no pertenece al negocio';
  end if;
  return new;
end $$;
create trigger mismo_negocio before insert or update on cuotas for each row execute function mismo_negocio_que_cobro();
create trigger mismo_negocio before insert or update on pagos for each row execute function mismo_negocio_que_cobro();
create trigger mismo_negocio before insert or update on recordatorios for each row execute function mismo_negocio_que_cobro();

alter table negocios enable row level security;
alter table usuarios enable row level security;
alter table qrs enable row level security;
alter table clientes enable row level security;
alter table articulos enable row level security;
alter table cobros enable row level security;
alter table cuotas enable row level security;
alter table pagos enable row level security;
alter table recordatorios enable row level security;
alter table solicitudes_plan enable row level security;
alter table borrados enable row level security;

-- Los negocios se crean con registrar_negocio(); la app solo puede leer y editar el suyo.
create policy leer on negocios for select using (id = mi_negocio());
create policy editar on negocios for update using (id = mi_negocio()) with check (id = mi_negocio());
create policy leer on usuarios for select using (negocio_id = mi_negocio());
create policy propio on qrs for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on clientes for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on articulos for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on cobros for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on cuotas for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on pagos for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy propio on recordatorios for all using (negocio_id = mi_negocio()) with check (negocio_id = mi_negocio());
create policy leer on solicitudes_plan for select using (negocio_id = mi_negocio());
create policy crear on solicitudes_plan for insert with check (negocio_id = mi_negocio() and estado = 'pendiente');
create policy leer on borrados for select using (negocio_id = mi_negocio());

-- ---------- Registro ----------
-- Primera vez: crea el negocio con el id que generó el teléfono (así los datos que ya tenía siguen valiendo).
-- Si el celular ya tenía negocio (otro teléfono o reinstalación), devuelve ese y no crea nada.
create or replace function registrar_negocio(p_id uuid, p_nombre text, p_rubro text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_neg uuid; v_cel text;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  select negocio_id into v_neg from usuarios where id = auth.uid();
  if v_neg is not null then return v_neg; end if;
  select coalesce(phone, '') into v_cel from auth.users where id = auth.uid();
  v_cel := regexp_replace(v_cel, '^\+?591', '');
  insert into negocios (id, nombre, rubro, celular) values (coalesce(p_id, gen_random_uuid()), p_nombre, coalesce(p_rubro, ''), v_cel)
  returning id into v_neg;
  insert into usuarios (id, negocio_id, celular, rol) values (auth.uid(), v_neg, v_cel, 'dueno');
  return v_neg;
end $$;
revoke all on function registrar_negocio(uuid, text, text) from public, anon;
grant execute on function registrar_negocio(uuid, text, text) to authenticated;

-- ---------- Página de pago pública (sin registro del cliente) ----------
-- Devuelve solo lo que el cliente necesita ver; nunca otros cobros ni datos privados del negocio.
create or replace function pagina_pago(p_codigo text)
returns table (negocio_id uuid, negocio text, logo_path text, concepto text, monto bigint, saldo bigint,
               vencimiento date, qr_path text, qr_tipo text, estado text, ultimo_rechazo text, reemplazado boolean)
language sql stable security definer set search_path = public as $$
  select n.id, n.nombre, n.logo_path, c.concepto, c.monto,
         greatest(0, c.monto - coalesce((select sum(p.monto) from pagos p where p.cobro_id = c.id and p.estado = 'confirmado'), 0)),
         coalesce((select min(k.vencimiento) from cuotas k where k.cobro_id = c.id and k.vencimiento >= current_date), c.vencimiento),
         coalesce(q.imagen_path, (select imagen_path from qrs where negocio_id = n.id and activo order by por_defecto desc limit 1)),
         coalesce(q.tipo, 'fijo'),
         case when c.anulado then 'anulado'
              when c.monto <= coalesce((select sum(p.monto) from pagos p where p.cobro_id = c.id and p.estado = 'confirmado'), 0) then 'pagado'
              when exists (select 1 from pagos p where p.cobro_id = c.id and p.estado = 'por_confirmar') then 'por_confirmar'
              else 'abierto' end,
         (select motivo_rechazo from pagos p where p.cobro_id = c.id and p.origen = 'cliente' and p.estado = 'rechazado' order by registrado desc limit 1),
         false
  from cobros c join negocios n on n.id = c.negocio_id left join qrs q on q.id = c.qr_id
  where c.enlace = upper(p_codigo)
  union all
  select null, null, null, null, null, null, null, null, null, 'reemplazado', null, true
  where not exists (select 1 from cobros where enlace = upper(p_codigo))
    and exists (select 1 from cobros where upper(p_codigo) = any(enlaces_anteriores))
$$;

-- El cliente sube su comprobante: queda Por confirmar; nunca puede marcar Pagado.
-- Límite: 5 comprobantes por cobro por día, para que nadie llene la bandeja del negocio.
create or replace function subir_comprobante(p_codigo text, p_monto bigint, p_comprobante_path text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_cobro uuid; v_neg uuid; v_saldo bigint; v_id uuid;
begin
  select id, negocio_id into v_cobro, v_neg from cobros where enlace = upper(p_codigo) and not anulado;
  if v_cobro is null then raise exception 'Enlace no válido'; end if;
  if (select count(*) from pagos where cobro_id = v_cobro and origen = 'cliente' and registrado > now() - interval '1 day') >= 5 then
    raise exception 'Demasiados comprobantes hoy';
  end if;
  if p_comprobante_path is not null and split_part(p_comprobante_path, '/', 1) <> v_neg::text then
    raise exception 'Comprobante no válido';
  end if;
  select greatest(0, c.monto - coalesce(sum(p.monto) filter (where p.estado = 'confirmado'), 0)) into v_saldo
  from cobros c left join pagos p on p.cobro_id = c.id where c.id = v_cobro group by c.monto;
  insert into pagos (negocio_id, cobro_id, monto, fecha, medio, comprobante_path, origen, estado)
  values (v_neg, v_cobro, case when coalesce(p_monto, 0) > 0 then p_monto else greatest(v_saldo, 1) end,
          (now() at time zone 'America/La_Paz')::date, 'qr', p_comprobante_path, 'cliente', 'por_confirmar')
  returning id into v_id;
  return v_id;
end $$;

grant execute on function pagina_pago(text) to anon, authenticated;
grant execute on function subir_comprobante(text, bigint, text) to anon, authenticated;

-- ---------- Imágenes (Supabase Storage) ----------
-- qrs y logos: públicos (el QR se muestra a cualquier cliente con el enlace; la ruta lleva ids imposibles de adivinar).
-- comprobantes: privados. Ruta: <negocio_id>/<archivo>. El cliente de la página de pago solo puede subir en
-- <negocio_id>/cliente/; solo el negocio puede verlos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('qrs', 'qrs', true, 2097152, array['image/jpeg','image/png','image/webp']),
  ('logos', 'logos', true, 1048576, array['image/jpeg','image/png','image/webp']),
  ('comprobantes', 'comprobantes', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "negocio sube sus imagenes" on storage.objects for insert to authenticated
  with check (bucket_id in ('qrs','logos','comprobantes') and (storage.foldername(name))[1] = mi_negocio()::text);
create policy "negocio cambia sus imagenes" on storage.objects for update to authenticated
  using (bucket_id in ('qrs','logos','comprobantes') and (storage.foldername(name))[1] = mi_negocio()::text);
create policy "negocio borra sus imagenes" on storage.objects for delete to authenticated
  using (bucket_id in ('qrs','logos','comprobantes') and (storage.foldername(name))[1] = mi_negocio()::text);
create policy "negocio ve sus comprobantes" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and (storage.foldername(name))[1] = mi_negocio()::text);
create policy "cliente sube comprobante" on storage.objects for insert to anon
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[2] = 'cliente'
              and exists (select 1 from public.negocios n where n.id::text = (storage.foldername(name))[1]));
