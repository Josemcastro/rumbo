-- =============================================================================
-- «Rumbo» — esquema de base de datos para Supabase (Postgres 15+)
--
-- Cómo usarlo: copia el archivo completo en el SQL Editor de tu proyecto de
-- Supabase y pulsa «Run». Se puede volver a ejecutar sin errores (por ejemplo,
-- tras actualizar la aplicación): no borra datos.
--
-- Diseño:
--   * Los datos viven en el esquema privado «rumbo», que NO se expone por la API.
--   * La única superficie pública son cuatro funciones «public.rumbo_*» con
--     SECURITY DEFINER: rumbo_create_space, rumbo_get_state, rumbo_get_rev y
--     rumbo_mutate. Todas reciben el secreto del enlace; en la base de datos solo
--     se guarda su SHA-256.
--   * Toda escritura pasa por rumbo_mutate: bloquea el espacio (FOR UPDATE),
--     aplica idempotencia por op_id, ejecuta la acción, reproduce el libro de
--     movimientos completo (si toca dinero) e incrementa la revisión.
--   * Importes en céntimos (bigint). Sin extensiones.
--   * Además de ahorros, objetivos y tareas: contratos firmados por los dos
--     (inmutables una vez firmados), un calendario de planes compartido y las
--     listas de regalos de cada persona con su perfil de tallas y gustos.
--
-- Actualizar una instalación existente: ejecutar este archivo completo encima.
-- Solo añade tablas, índices y funciones (create ... if not exists / create or
-- replace); los datos que ya existen no se tocan.
-- =============================================================================

-- Roles de Supabase (ya existen en Supabase; se crean solo en entornos de prueba
-- como PGlite para que el script sea idéntico en ambos sitios).
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end
$$;

create schema if not exists rumbo;
revoke all on schema rumbo from public;
revoke all on schema rumbo from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------

create table if not exists rumbo.settings (
  id               int  primary key default 1 check (id = 1),
  max_real_spaces  int  not null default 3 check (max_real_spaces >= 0),
  setup_code       text null
);
insert into rumbo.settings (id) values (1) on conflict (id) do nothing;

create table if not exists rumbo.spaces (
  id          bigint generated always as identity primary key,
  token_hash  text        not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  name_a      text        not null default '',
  name_b      text        not null default '',
  is_demo     boolean     not null default false,
  rev         bigint      not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists spaces_demo_created_idx on rumbo.spaces (is_demo, created_at);

create table if not exists rumbo.tabs (
  id          bigint generated always as identity primary key,
  space_id    bigint      not null references rumbo.spaces (id) on delete cascade,
  name        text        not null check (char_length(name) between 1 and 40),
  position    int         not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists tabs_space_idx on rumbo.tabs (space_id, position);

create table if not exists rumbo.goals (
  id                 bigint generated always as identity primary key,
  space_id           bigint      not null references rumbo.spaces (id) on delete cascade,
  tab_id             bigint      not null references rumbo.tabs (id),
  name               text        not null check (char_length(name) between 1 and 80),
  description        text        not null default '',
  target_cents       bigint      not null check (target_cents > 0 and target_cents <= 100000000000),
  beneficiary        text        not null default 'both' check (beneficiary in ('both', 'a', 'b')),
  priority           text        not null default 'medium' check (priority in ('high', 'medium', 'low')),
  desired_date       date        null,
  notes              text        not null default '',
  status             text        not null default 'active' check (status in ('active', 'paused', 'done', 'archived')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  last_activity_at   timestamptz not null default now(),
  status_changed_at  timestamptz not null default now()
);
create index if not exists goals_space_idx on rumbo.goals (space_id);
create index if not exists goals_tab_idx on rumbo.goals (tab_id);

create table if not exists rumbo.budget_items (
  id            bigint generated always as identity primary key,
  goal_id       bigint not null references rumbo.goals (id) on delete cascade,
  label         text   not null check (char_length(label) between 1 and 80),
  amount_cents  bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  position      int    not null
);
create index if not exists budget_items_goal_idx on rumbo.budget_items (goal_id, position);

create table if not exists rumbo.tasks (
  id            bigint generated always as identity primary key,
  goal_id       bigint      not null references rumbo.goals (id) on delete cascade,
  title         text        not null check (char_length(title) between 1 and 120),
  done          boolean     not null default false,
  assignee      text        null check (assignee in ('a', 'b', 'both')),
  due_date      date        null,
  note          text        not null default '',
  position      int         not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz null
);
create index if not exists tasks_goal_idx on rumbo.tasks (goal_id, position);

create table if not exists rumbo.movements (
  id              bigint generated always as identity primary key,
  space_id        bigint      not null references rumbo.spaces (id) on delete cascade,
  kind            text        not null check (kind in ('deposit', 'deposit_to_goal', 'allocate', 'release',
                                                       'transfer', 'payment', 'withdrawal')),
  amount_cents    bigint      not null check (amount_cents > 0 and amount_cents <= 100000000000),
  date            date        not null,
  attribution     text        null check (attribution in ('a', 'b', 'joint')),
  note            text        not null default '',
  goal_id         bigint      null references rumbo.goals (id) on delete restrict,
  to_goal_id      bigint      null references rumbo.goals (id) on delete restrict,
  is_initial      boolean     not null default false,
  group_id        text        null,
  status          text        not null default 'valid' check (status in ('valid', 'voided', 'corrected')),
  order_key       bigint      not null,
  corrects_id     bigint      null references rumbo.movements (id),
  replaced_by_id  bigint      null references rumbo.movements (id),
  void_reason     text        not null default '',
  voided_at       timestamptz null,
  created_at      timestamptz not null default now()
);
create index if not exists movements_space_order_idx on rumbo.movements (space_id, order_key, id);
create index if not exists movements_goal_idx on rumbo.movements (goal_id);
create index if not exists movements_to_goal_idx on rumbo.movements (to_goal_id);
create index if not exists movements_group_idx on rumbo.movements (space_id, group_id);

create table if not exists rumbo.ops (
  space_id    bigint      not null references rumbo.spaces (id) on delete cascade,
  op_id       text        not null,
  action      text        not null,
  response    jsonb       not null,
  created_at  timestamptz not null default now(),
  primary key (space_id, op_id)
);

-- Contratos: acuerdos escritos que firman los dos. Desde la primera firma el
-- texto queda congelado (status 'signing'); firmado por ambos ('signed') ya no
-- se puede modificar ni borrar nunca: solo rescindir, también con la firma de
-- los dos ('rescinded'), conservando el texto y todas las firmas.
-- content_hash: SHA-256 del contenido, guardado al congelarse (ver
-- rumbo.contract_hash). Los disparadores de más abajo impiden cambiarlo.
-- doc_format: versión de la redacción que la app genera alrededor de estos
-- campos (encabezado, «REUNIDOS», fórmulas de cierre…). Se fija al crear el
-- contrato, no se edita y entra en la huella: un contrato firmado se sigue
-- mostrando con la redacción con la que se firmó.
create table if not exists rumbo.contracts (
  id              bigint generated always as identity primary key,
  space_id        bigint      not null references rumbo.spaces (id) on delete cascade,
  title           text        not null check (char_length(title) between 1 and 120),
  template        text        not null default 'custom' check (template ~ '^[a-z_]{1,30}$'),
  doc_format      smallint    not null default 1 check (doc_format between 1 and 999),
  place           text        not null default '' check (char_length(place) <= 120),
  party_a_name    text        not null check (char_length(party_a_name) between 1 and 80),
  party_b_name    text        not null check (char_length(party_b_name) between 1 and 80),
  effective_date  date        null,
  end_date        date        null,
  intro           text        not null default '' check (char_length(intro) <= 6000),
  clauses         jsonb       not null check (case when jsonb_typeof(clauses) = 'array'
                                                   then jsonb_array_length(clauses) between 1 and 60
                                                   else false end),
  status          text        not null default 'draft' check (status in ('draft', 'signing', 'signed', 'rescinded')),
  content_hash    text        null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  signed_at       timestamptz null,
  rescinded_at    timestamptz null,
  constraint contracts_dates_check check (end_date is null or effective_date is null or end_date >= effective_date),
  constraint contracts_hash_check check ((status = 'draft') = (content_hash is null)),
  constraint contracts_signed_at_check check ((status in ('signed', 'rescinded')) = (signed_at is not null)),
  constraint contracts_rescinded_at_check check ((status = 'rescinded') = (rescinded_at is not null))
);
create index if not exists contracts_space_idx on rumbo.contracts (space_id, id);
-- Re-ejecutable: añade doc_format si la tabla se creó con una versión de este
-- archivo anterior a la columna (en producción, la tabla nace ya con ella).
alter table rumbo.contracts add column if not exists doc_format smallint not null default 1
  check (doc_format between 1 and 999);

-- Firmas: 'sign' firma el contrato; 'rescind' firma su rescisión. Cada firma
-- guarda el nombre escrito, el trazo manuscrito (solo datos de trazado SVG) y
-- la huella del contenido firmado. Una por persona y propósito.
create table if not exists rumbo.contract_signatures (
  id             bigint generated always as identity primary key,
  contract_id    bigint      not null references rumbo.contracts (id) on delete cascade,
  signer         text        not null check (signer in ('a', 'b')),
  purpose        text        not null check (purpose in ('sign', 'rescind')),
  typed_name     text        not null check (char_length(typed_name) between 1 and 80),
  signature_svg  text        not null check (char_length(signature_svg) between 1 and 20000
                                             and signature_svg ~ '^[MmLlHhVvCcQqZz0-9 ,.-]+$'),
  content_hash   text        not null check (content_hash ~ '^[0-9a-f]{64}$'),
  signed_at      timestamptz not null default now(),
  constraint contract_signatures_unique unique (contract_id, signer, purpose)
);

-- Planes: calendario compartido. Fechas y horas «de reloj» (sin zona horaria).
-- Un plan dura como máximo 366 días (y menos que su periodo si se repite).
create table if not exists rumbo.events (
  id            bigint generated always as identity primary key,
  space_id      bigint      not null references rumbo.spaces (id) on delete cascade,
  title         text        not null check (char_length(title) between 1 and 120),
  start_date    date        not null,
  end_date      date        null,
  all_day       boolean     not null default false,
  start_time    time        null,
  end_time      time        null,
  place         text        not null default '' check (char_length(place) <= 200),
  url           text        not null default '' check (char_length(url) <= 2000
                                                       and (url = '' or url ~* '^https?://[^[:space:][:cntrl:]<>"]+$')),
  notes         text        not null default '' check (char_length(notes) <= 2000),
  category      text        not null default 'plan' check (category in ('plan', 'date', 'trip', 'family', 'friends',
                                                                       'work', 'health', 'home', 'birthday', 'other')),
  who           text        not null default 'both' check (who in ('both', 'a', 'b')),
  repeat        text        not null default 'none' check (repeat in ('none', 'weekly', 'monthly', 'yearly')),
  repeat_until  date        null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint events_end_date_check check (end_date is null or (end_date >= start_date and end_date - start_date <=
    case repeat when 'weekly' then 6 when 'monthly' then 27 when 'yearly' then 364 else 365 end)),
  constraint events_times_check check (case when all_day then start_time is null and end_time is null
                                            else start_time is not null end),
  constraint events_end_time_check check (end_time is null or (start_time is not null
    and (coalesce(end_date, start_date) > start_date or end_time > start_time))),
  constraint events_repeat_until_check check (repeat_until is null or (repeat <> 'none' and repeat_until >= start_date))
);
create index if not exists events_space_idx on rumbo.events (space_id, start_date);

-- Regalos: la lista de deseos de cada persona (owner). La otra persona puede
-- marcar «lo regalo yo» (reserved_by, siempre distinto de owner).
create table if not exists rumbo.gifts (
  id           bigint generated always as identity primary key,
  space_id     bigint      not null references rumbo.spaces (id) on delete cascade,
  owner        text        not null check (owner in ('a', 'b')),
  name         text        not null check (char_length(name) between 1 and 120),
  category     text        not null default 'other' check (category in ('clothing', 'shoes', 'accessories', 'jewelry',
                                                                        'beauty', 'tech', 'books', 'home', 'experience',
                                                                        'hobby', 'other')),
  brand        text        not null default '' check (char_length(brand) <= 80),
  store        text        not null default '' check (char_length(store) <= 80),
  size         text        not null default '' check (char_length(size) <= 40),
  color        text        not null default '' check (char_length(color) <= 60),
  price_cents  bigint      null check (price_cents > 0 and price_cents <= 100000000000),
  url          text        not null default '' check (char_length(url) <= 2000
                                                      and (url = '' or url ~* '^https?://[^[:space:][:cntrl:]<>"]+$')),
  notes        text        not null default '' check (char_length(notes) <= 1000),
  priority     text        not null default 'medium' check (priority in ('high', 'medium', 'low')),
  status       text        not null default 'wanted' check (status in ('wanted', 'received')),
  reserved_by  text        null check (reserved_by in ('a', 'b')),
  reserved_at  timestamptz null,
  received_at  timestamptz null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint gifts_reserved_check check (reserved_by is null or reserved_by <> owner),
  constraint gifts_reserved_at_check check ((reserved_by is null) = (reserved_at is null)),
  constraint gifts_received_at_check check ((status = 'received') = (received_at is not null))
);
create index if not exists gifts_space_idx on rumbo.gifts (space_id, owner, id);

-- Perfil de regalos de cada persona (tallas y gustos). Se crea al guardarlo
-- por primera vez; hasta entonces la API devuelve valores vacíos.
create table if not exists rumbo.gift_profiles (
  space_id         bigint      not null references rumbo.spaces (id) on delete cascade,
  person           text        not null check (person in ('a', 'b')),
  sizes            jsonb       not null default '{}'::jsonb check (jsonb_typeof(sizes) = 'object'),
  favorite_colors  text        not null default '' check (char_length(favorite_colors) <= 300),
  favorite_brands  text        not null default '' check (char_length(favorite_brands) <= 300),
  likes            text        not null default '' check (char_length(likes) <= 1000),
  dislikes         text        not null default '' check (char_length(dislikes) <= 1000),
  updated_at       timestamptz not null default now(),
  primary key (space_id, person)
);

-- Defensa en profundidad: RLS activado y sin políticas (nadie salvo el
-- propietario de las funciones puede leer o escribir directamente).
alter table rumbo.settings            enable row level security;
alter table rumbo.spaces              enable row level security;
alter table rumbo.tabs                enable row level security;
alter table rumbo.goals               enable row level security;
alter table rumbo.budget_items        enable row level security;
alter table rumbo.tasks               enable row level security;
alter table rumbo.movements           enable row level security;
alter table rumbo.ops                 enable row level security;
alter table rumbo.contracts           enable row level security;
alter table rumbo.contract_signatures enable row level security;
alter table rumbo.events              enable row level security;
alter table rumbo.gifts               enable row level security;
alter table rumbo.gift_profiles       enable row level security;

-- -----------------------------------------------------------------------------
-- Utilidades: errores, formato, fechas
-- -----------------------------------------------------------------------------

-- Lanza un error de la API. El mensaje es un JSON que el cliente interpreta.
create or replace function rumbo.fail(
  p_code text, p_message text,
  p_fields jsonb default null, p_details jsonb default null, p_current jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_err jsonb := jsonb_build_object('code', p_code, 'message', p_message);
begin
  if p_fields is not null then
    v_err := v_err || jsonb_build_object('fields', p_fields);
  end if;
  if p_details is not null then
    v_err := v_err || jsonb_build_object('details', p_details);
  end if;
  if p_current is not null then
    v_err := v_err || jsonb_build_object('current', p_current);
  end if;
  raise exception using errcode = 'P0001', message = v_err::text;
end
$$;

-- Si hay errores por campo, lanza «validation».
create or replace function rumbo.require_valid(p_errors jsonb, p_message text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_errors is not null and p_errors <> '{}'::jsonb then
    perform rumbo.fail('validation', coalesce(p_message, 'Revisa los campos marcados.'), p_errors);
  end if;
end
$$;

-- 125050 -> «1.250,50 €» (separador de miles también con cuatro cifras).
create or replace function rumbo.fmt_eur(p_cents bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_cents < 0 then '-' else '' end
         || regexp_replace((abs(p_cents) / 100)::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
         || ',' || lpad((abs(p_cents) % 100)::text, 2, '0') || ' €'
$$;

-- 2026-03-12 -> «12/03/2026».
create or replace function rumbo.fmt_date(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_date::timestamp, 'DD/MM/YYYY')
$$;

-- Marca de tiempo ISO en UTC: «2026-03-12T10:20:30Z».
create or replace function rumbo.ts(p_ts timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(timezone(interval '0 hours', p_ts), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

-- Fecha de hoy en España (con respaldo UTC si no hay datos de zonas horarias).
create or replace function rumbo.today()
returns date
language plpgsql
stable
set search_path = ''
as $$
begin
  return timezone('Europe/Madrid', now())::date;
exception when others then
  return timezone(interval '0 hours', now())::date;
end
$$;

create or replace function rumbo.secret_hash(p_secret text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')
$$;

create or replace function rumbo.valid_secret(p_secret text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_secret is not null and p_secret ~ '^[A-Za-z0-9_-]{43,128}$'
$$;

-- -----------------------------------------------------------------------------
-- Validación de valores JSON
--
-- Especificaciones de campo:
--   text:MIN:MAX   texto recortado; con MIN = 0, null equivale a ''.
--   amount         entero de céntimos 1..100000000000 ('amount?' admite null).
--   id             entero positivo ('id?' admite null).
--   bool           booleano.
--   date           'AAAA-MM-DD' válida ('date?' admite null o '').
--   enum:a|b|c     uno de los valores ('enum?:…' admite null).
--   time           hora 'HH:MM' de 00:00 a 23:59 ('HH:MM:SS' se acepta y se
--                  guarda sin segundos; 'time?' admite null o '').
--   url:MAX        enlace recortado que empieza por http:// o https:// sin
--                  espacios, comillas ni < >; '' o null equivalen a ''.
--   key:MIN:MAX    clave de letras minúsculas y guiones bajos ('key?' admite null).
--   clauses        lista de cláusulas de contrato (ver rumbo.parse_clauses).
-- Un '!' final en parse_obj marca el campo como obligatorio.
-- Devuelve {"v": valor normalizado} o {"e": "mensaje"}.
-- -----------------------------------------------------------------------------

create or replace function rumbo.parse_field(p_spec text, p_val jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_type      text := split_part(p_spec, ':', 1);
  v_arg1      text := split_part(p_spec, ':', 2);
  v_arg2      text := split_part(p_spec, ':', 3);
  v_nullable  boolean := false;
  v_jt        text := coalesce(jsonb_typeof(p_val), 'null');
  v_txt       text;
  v_num       numeric;
  v_year      int;
  v_month     int;
  v_day       int;
  v_last_day  int;
  v_r         jsonb;
begin
  if right(v_type, 1) = '?' then
    v_nullable := true;
    v_type := left(v_type, -1);
  end if;

  if v_jt = 'null' then
    if v_type = 'text' then
      if coalesce(nullif(v_arg1, '')::int, 0) = 0 then
        return jsonb_build_object('v', '');
      end if;
      return jsonb_build_object('e', 'Este campo es obligatorio.');
    end if;
    if v_type = 'url' then
      return jsonb_build_object('v', '');
    end if;
    if v_nullable then
      return jsonb_build_object('v', 'null'::jsonb);
    end if;
  end if;

  case v_type
    when 'text' then
      if v_jt <> 'string' then
        return jsonb_build_object('e', 'Debe ser un texto.');
      end if;
      v_txt := regexp_replace(p_val #>> '{}', '^\s+|\s+$', '', 'g');
      if char_length(v_txt) < v_arg1::int then
        return jsonb_build_object('e', 'Este campo es obligatorio.');
      end if;
      if char_length(v_txt) > v_arg2::int then
        return jsonb_build_object('e', format('Máximo %s caracteres.', v_arg2));
      end if;
      return jsonb_build_object('v', to_jsonb(v_txt));

    when 'amount' then
      if v_jt <> 'number' then
        return jsonb_build_object('e', 'Debe ser un importe en céntimos (número entero).');
      end if;
      v_num := (p_val #>> '{}')::numeric;
      if v_num <> trunc(v_num) then
        return jsonb_build_object('e', 'Debe ser un importe en céntimos (número entero).');
      end if;
      if v_num <= 0 then
        return jsonb_build_object('e', 'El importe debe ser mayor que cero.');
      end if;
      if v_num > 100000000000 then
        return jsonb_build_object('e', 'El importe es demasiado alto.');
      end if;
      return jsonb_build_object('v', to_jsonb(v_num::bigint));

    when 'id' then
      if v_jt <> 'number' then
        return jsonb_build_object('e', 'Identificador no válido.');
      end if;
      v_num := (p_val #>> '{}')::numeric;
      if v_num <> trunc(v_num) or v_num < 1 or v_num > 9223372036854775807 then
        return jsonb_build_object('e', 'Identificador no válido.');
      end if;
      return jsonb_build_object('v', to_jsonb(v_num::bigint));

    when 'bool' then
      if v_jt <> 'boolean' then
        return jsonb_build_object('e', 'Debe ser verdadero o falso.');
      end if;
      return jsonb_build_object('v', p_val);

    when 'date' then
      if v_jt = 'string' and p_val #>> '{}' = '' and v_nullable then
        return jsonb_build_object('v', 'null'::jsonb);
      end if;
      if v_jt <> 'string' or (p_val #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        return jsonb_build_object('e', 'Fecha no válida (AAAA-MM-DD).');
      end if;
      v_txt := p_val #>> '{}';
      v_year := split_part(v_txt, '-', 1)::int;
      v_month := split_part(v_txt, '-', 2)::int;
      v_day := split_part(v_txt, '-', 3)::int;
      if v_year < 1900 or v_year > 2200 then
        return jsonb_build_object('e', 'La fecha está fuera de rango.');
      end if;
      if v_month < 1 or v_month > 12 or v_day < 1 then
        return jsonb_build_object('e', 'Fecha no válida.');
      end if;
      v_last_day := extract(day from (make_date(v_year, v_month, 1) + interval '1 month' - interval '1 day'))::int;
      if v_day > v_last_day then
        return jsonb_build_object('e', 'Fecha no válida.');
      end if;
      return jsonb_build_object('v', to_jsonb(v_txt));

    when 'enum' then
      if v_jt <> 'string' or not ((p_val #>> '{}') = any (string_to_array(v_arg1, '|'))) then
        return jsonb_build_object('e', 'Valor no válido.');
      end if;
      return jsonb_build_object('v', p_val);

    when 'time' then
      if v_jt = 'string' and p_val #>> '{}' = '' and v_nullable then
        return jsonb_build_object('v', 'null'::jsonb);
      end if;
      if v_jt <> 'string' or (p_val #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then
        return jsonb_build_object('e', 'Hora no válida (HH:MM).');
      end if;
      return jsonb_build_object('v', to_jsonb(left(p_val #>> '{}', 5)));

    when 'url' then
      if v_jt <> 'string' then
        return jsonb_build_object('e', 'Debe ser un texto.');
      end if;
      v_txt := regexp_replace(p_val #>> '{}', '^\s+|\s+$', '', 'g');
      if char_length(v_txt) > v_arg1::int then
        return jsonb_build_object('e', format('Máximo %s caracteres.', v_arg1));
      end if;
      if v_txt <> '' and v_txt !~* '^https?://[^[:space:][:cntrl:]<>"]+$' then
        return jsonb_build_object('e', 'Escribe el enlace completo, empezando por https:// y sin espacios.');
      end if;
      return jsonb_build_object('v', to_jsonb(v_txt));

    when 'key' then
      if v_jt <> 'string' or (p_val #>> '{}') !~ '^[a-z_]+$'
         or char_length(p_val #>> '{}') < v_arg1::int or char_length(p_val #>> '{}') > v_arg2::int then
        return jsonb_build_object('e', 'Valor no válido.');
      end if;
      return jsonb_build_object('v', p_val);

    when 'clauses' then
      v_r := rumbo.parse_clauses(p_val, 'clauses');
      if v_r -> 'errors' <> '{}'::jsonb then
        return jsonb_build_object('e', coalesce(v_r -> 'errors' -> 'clauses', to_jsonb('Revisa las cláusulas.'::text)));
      end if;
      return jsonb_build_object('v', v_r -> 'items');

    else
      raise exception 'Especificación de campo desconocida: %', p_spec;
  end case;
end
$$;

-- Valida varios campos de un objeto. Devuelve {"values": {...}, "errors": {...}};
-- en «values» solo están los campos presentes y válidos.
create or replace function rumbo.parse_obj(p_obj jsonb, p_specs jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key       text;
  v_spec      text;
  v_required  boolean;
  v_r         jsonb;
  v_values    jsonb := '{}'::jsonb;
  v_errors    jsonb := '{}'::jsonb;
begin
  for v_key, v_spec in select e.key, e.value #>> '{}' from jsonb_each(p_specs) as e loop
    v_required := right(v_spec, 1) = '!';
    if v_required then
      v_spec := left(v_spec, -1);
    end if;
    if p_obj is null or not (p_obj ? v_key) then
      if v_required then
        v_errors := v_errors || jsonb_build_object(v_key, 'Este campo es obligatorio.');
      end if;
      continue;
    end if;
    v_r := rumbo.parse_field(v_spec, p_obj -> v_key);
    if v_r ? 'e' then
      v_errors := v_errors || jsonb_build_object(v_key, v_r -> 'e');
    else
      v_values := v_values || jsonb_build_object(v_key, v_r -> 'v');
    end if;
  end loop;
  return jsonb_build_object('values', v_values, 'errors', v_errors);
end
$$;

-- Compare-and-set por campo. p_payload = {changes, base}. Devuelve
-- {"updates": {...campos a aplicar}, "conflicts": {...}}; los errores de
-- formato se lanzan como «validation».
create or replace function rumbo.cas(p_payload jsonb, p_current jsonb, p_specs jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_changes    jsonb := p_payload -> 'changes';
  v_base       jsonb := p_payload -> 'base';
  v_errors     jsonb := '{}'::jsonb;
  v_parsed     jsonb := '{}'::jsonb;
  v_updates    jsonb := '{}'::jsonb;
  v_conflicts  jsonb := '{}'::jsonb;
  v_key        text;
  v_val        jsonb;
  v_r          jsonb;
  v_cur        jsonb;
  v_seen       jsonb;
begin
  if v_changes is null or jsonb_typeof(v_changes) <> 'object' then
    perform rumbo.require_valid(jsonb_build_object('changes', 'Faltan los cambios.'));
  end if;
  if v_base is not null and jsonb_typeof(v_base) = 'null' then
    v_base := null;
  end if;
  if v_base is not null and jsonb_typeof(v_base) <> 'object' then
    perform rumbo.require_valid(jsonb_build_object('base', 'Formato no válido.'));
  end if;

  for v_key, v_val in select e.key, e.value from jsonb_each(v_changes) as e loop
    if not (p_specs ? v_key) then
      v_errors := v_errors || jsonb_build_object(v_key, 'Este campo no se puede editar.');
      continue;
    end if;
    v_r := rumbo.parse_field(p_specs ->> v_key, v_val);
    if v_r ? 'e' then
      v_errors := v_errors || jsonb_build_object(v_key, v_r -> 'e');
    else
      v_parsed := v_parsed || jsonb_build_object(v_key, v_r -> 'v');
    end if;
  end loop;
  perform rumbo.require_valid(v_errors);

  for v_key, v_val in select e.key, e.value from jsonb_each(v_parsed) as e loop
    v_cur := coalesce(p_current -> v_key, 'null'::jsonb);
    if v_cur = v_val then
      continue;  -- ya tiene ese valor: no es conflicto
    end if;
    if v_base is not null and v_base ? v_key then
      v_r := rumbo.parse_field(p_specs ->> v_key, v_base -> v_key);
      v_seen := coalesce(v_r -> 'v', v_base -> v_key);
      if v_seen is distinct from v_cur then
        v_conflicts := v_conflicts || jsonb_build_object(v_key, 'Cambió en otro dispositivo.');
        continue;
      end if;
    end if;
    v_updates := v_updates || jsonb_build_object(v_key, v_val);
  end loop;

  return jsonb_build_object('updates', v_updates, 'conflicts', v_conflicts);
end
$$;

-- Lista JSON de identificadores enteros (para reordenar).
create or replace function rumbo.parse_id_list(p_val jsonb)
returns bigint[]
language plpgsql
set search_path = ''
as $$
declare
  v_ids  bigint[] := '{}'::bigint[];
  v_el   jsonb;
  v_r    jsonb;
begin
  if p_val is null or jsonb_typeof(p_val) <> 'array' or jsonb_array_length(p_val) > 1000 then
    perform rumbo.require_valid(jsonb_build_object('order', 'El orden debe ser una lista de identificadores.'));
  end if;
  for v_el in select e.val from jsonb_array_elements(p_val) as e(val) loop
    v_r := rumbo.parse_field('id', v_el);
    if v_r ? 'e' then
      perform rumbo.require_valid(jsonb_build_object('order', 'El orden debe ser una lista de identificadores.'));
    end if;
    v_ids := v_ids || (v_r ->> 'v')::bigint;
  end loop;
  return v_ids;
end
$$;

-- Partidas de presupuesto: {"items": [{label, amount_cents}], "errors": {...}}.
create or replace function rumbo.parse_items(p_val jsonb, p_key text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_items   jsonb := '[]'::jsonb;
  v_errors  jsonb := '{}'::jsonb;
  v_el      jsonb;
  v_idx     bigint;
  v_r       jsonb;
  v_key     text;
  v_msg     jsonb;
  v_sum     numeric := 0;
begin
  if p_val is null or jsonb_typeof(p_val) = 'null' then
    return jsonb_build_object('items', v_items, 'errors', v_errors);
  end if;
  if jsonb_typeof(p_val) <> 'array' then
    return jsonb_build_object('items', v_items,
                              'errors', jsonb_build_object(p_key, 'Debe ser una lista de partidas.'));
  end if;
  if jsonb_array_length(p_val) > 50 then
    return jsonb_build_object('items', v_items,
                              'errors', jsonb_build_object(p_key, 'Como máximo 50 partidas.'));
  end if;
  for v_el, v_idx in select e.val, e.idx from jsonb_array_elements(p_val) with ordinality as e(val, idx) loop
    if jsonb_typeof(v_el) <> 'object' then
      v_errors := v_errors || jsonb_build_object(format('%s.%s', p_key, v_idx - 1), 'Partida no válida.');
      continue;
    end if;
    v_r := rumbo.parse_obj(v_el, '{"label": "text:1:80!", "amount_cents": "amount!"}'::jsonb);
    if v_r -> 'errors' <> '{}'::jsonb then
      for v_key, v_msg in select e.key, e.value from jsonb_each(v_r -> 'errors') as e loop
        v_errors := v_errors || jsonb_build_object(format('%s.%s.%s', p_key, v_idx - 1, v_key), v_msg);
      end loop;
      continue;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'label', v_r -> 'values' ->> 'label',
      'amount_cents', (v_r -> 'values' ->> 'amount_cents')::bigint));
    v_sum := v_sum + (v_r -> 'values' ->> 'amount_cents')::numeric;
  end loop;
  if v_sum > 100000000000 then
    v_errors := v_errors || jsonb_build_object(p_key, 'La suma de las partidas es demasiado alta.');
  end if;
  return jsonb_build_object('items', v_items, 'errors', v_errors);
end
$$;

-- Cláusulas de un contrato: {"items": [{title, body}], "errors": {...}}.
-- De 1 a 60 cláusulas; título opcional (0..120) y texto obligatorio (1..6000).
-- Se guardan normalizadas: solo title y body, recortados.
create or replace function rumbo.parse_clauses(p_val jsonb, p_key text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_items   jsonb := '[]'::jsonb;
  v_errors  jsonb := '{}'::jsonb;
  v_el      jsonb;
  v_idx     bigint;
  v_r       jsonb;
  v_key     text;
  v_msg     jsonb;
begin
  if p_val is null or jsonb_typeof(p_val) <> 'array' then
    return jsonb_build_object('items', v_items,
                              'errors', jsonb_build_object(p_key, 'Debe ser una lista de cláusulas.'));
  end if;
  if jsonb_array_length(p_val) = 0 then
    return jsonb_build_object('items', v_items,
                              'errors', jsonb_build_object(p_key, 'Añade al menos una cláusula.'));
  end if;
  if jsonb_array_length(p_val) > 60 then
    return jsonb_build_object('items', v_items,
                              'errors', jsonb_build_object(p_key, 'Como máximo 60 cláusulas.'));
  end if;
  for v_el, v_idx in select e.val, e.idx from jsonb_array_elements(p_val) with ordinality as e(val, idx) loop
    if jsonb_typeof(v_el) <> 'object' then
      v_errors := v_errors || jsonb_build_object(format('%s.%s', p_key, v_idx - 1), 'Cláusula no válida.');
      continue;
    end if;
    v_r := rumbo.parse_obj(v_el, '{"title": "text:0:120", "body": "text:1:6000!"}'::jsonb);
    if v_r -> 'errors' <> '{}'::jsonb then
      for v_key, v_msg in select e.key, e.value from jsonb_each(v_r -> 'errors') as e loop
        if v_key = 'body' and v_msg = to_jsonb('Este campo es obligatorio.'::text) then
          v_msg := to_jsonb('Escribe el texto de la cláusula.'::text);
        end if;
        v_errors := v_errors || jsonb_build_object(format('%s.%s.%s', p_key, v_idx - 1, v_key), v_msg);
      end loop;
      continue;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'title', coalesce(v_r -> 'values' ->> 'title', ''),
      'body', v_r -> 'values' ->> 'body'));
  end loop;
  return jsonb_build_object('items', v_items, 'errors', v_errors);
end
$$;

-- Firma manuscrita: solo datos de trazado SVG (comandos M L H V C Q Z en
-- mayúscula o minúscula, cifras, espacios, comas, puntos y signos menos),
-- empezando por M/m, de 1 a 20000 caracteres. Los saltos de línea y espacios
-- repetidos se normalizan a un espacio. Devuelve {"v": trazo} o {"e": mensaje}.
create or replace function rumbo.parse_signature(p_val jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_txt  text;
begin
  if p_val is null or jsonb_typeof(p_val) = 'null' then
    return jsonb_build_object('e', 'Falta la firma: dibújala en el recuadro.');
  end if;
  if jsonb_typeof(p_val) <> 'string' then
    return jsonb_build_object('e', 'La firma no es válida. Bórrala y vuelve a firmar.');
  end if;
  v_txt := btrim(regexp_replace(p_val #>> '{}', '\s+', ' ', 'g'));
  if v_txt = '' then
    return jsonb_build_object('e', 'Falta la firma: dibújala en el recuadro.');
  end if;
  if char_length(v_txt) > 20000 then
    return jsonb_build_object('e', 'La firma es demasiado larga. Bórrala y vuelve a firmar con un trazo más sencillo.');
  end if;
  if v_txt !~ '^[Mm][MmLlHhVvCcQqZz0-9 ,.-]*$' or v_txt !~ '[0-9]' then
    return jsonb_build_object('e', 'La firma no es válida. Bórrala y vuelve a firmar.');
  end if;
  return jsonb_build_object('v', to_jsonb(v_txt));
end
$$;

-- Huella del contenido de un contrato: SHA-256 en hexadecimal de su forma
-- canónica, jsonb_build_object(...)::text (orden de claves y separadores
-- deterministas: claves por longitud y luego por bytes, ", " y ": "):
--   {"intro": …, "place": …, "title": …, "clauses": [{"body": …, "title": …}, …],
--    "end_date": …, "template": …, "doc_format": N, "party_a_name": …,
--    "party_b_name": …, "effective_date": …}
-- con las fechas como 'AAAA-MM-DD' o null y doc_format como número (sin comillas).
-- La versión anterior, sin doc_format, solo existió en bases de pruebas locales
-- (los contratos que se firmaron con ella allí aparecerán como no verificados).
drop function if exists rumbo.contract_hash(text, text, text, text, text, date, date, text, jsonb);
create or replace function rumbo.contract_hash(
  p_title text, p_template text, p_place text, p_party_a_name text, p_party_b_name text,
  p_effective_date date, p_end_date date, p_intro text, p_clauses jsonb, p_doc_format smallint)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'title', p_title, 'template', p_template, 'place', p_place,
    'party_a_name', p_party_a_name, 'party_b_name', p_party_b_name,
    'effective_date', to_char(p_effective_date::timestamp, 'YYYY-MM-DD'),
    'end_date', to_char(p_end_date::timestamp, 'YYYY-MM-DD'),
    'intro', p_intro, 'clauses', p_clauses, 'doc_format', p_doc_format)::text, 'UTF8')), 'hex')
$$;

-- Tallas del perfil de regalos (claves admitidas, en orden de presentación).
create or replace function rumbo.gift_size_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['top', 'bottom', 'jeans', 'dress_suit', 'shoes', 'ring', 'hat', 'other']::text[]
$$;

-- -----------------------------------------------------------------------------
-- Libro de movimientos
-- -----------------------------------------------------------------------------

create or replace function rumbo.goal_label(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_name is null then 'el objetivo' else '«' || p_name || '»' end
$$;

-- «la asignación de 300,00 € a «Moto» del 12/03/2026»
create or replace function rumbo.describe_movement(
  p_kind text, p_amount bigint, p_date date, p_is_initial boolean, p_goal_name text, p_to_goal_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_amount  text := rumbo.fmt_eur(p_amount);
  v_when    text := rumbo.fmt_date(p_date);
  v_goal    text := rumbo.goal_label(p_goal_name);
begin
  return case p_kind
    when 'deposit' then
      case when p_is_initial then 'los ahorros iniciales' else 'el ahorro' end
      || format(' de %s del %s', v_amount, v_when)
    when 'deposit_to_goal' then format('el ahorro de %s para %s del %s', v_amount, v_goal, v_when)
    when 'allocate' then format('la asignación de %s a %s del %s', v_amount, v_goal, v_when)
    when 'release' then format('la liberación de %s de %s del %s', v_amount, v_goal, v_when)
    when 'transfer' then format('el traspaso de %s de %s a %s del %s', v_amount, v_goal,
                                rumbo.goal_label(p_to_goal_name), v_when)
    when 'payment' then format('el pago de %s de %s del %s', v_amount, v_goal, v_when)
    when 'withdrawal' then format('la salida de %s del %s', v_amount, v_when)
    else format('el movimiento de %s del %s', v_amount, v_when)
  end;
end
$$;

-- Reproduce el libro completo del espacio en orden (order_key, id) y exige,
-- tras CADA movimiento, total >= 0, cada reserva >= 0 y disponible >= 0.
-- Devuelve {total_cents, allocated_cents, available_cents, reserves:{goal_id:c},
-- paid:{goal_id:c}} o lanza «ledger_conflict» explicando el primer movimiento
-- que queda imposible.
create or replace function rumbo.replay(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_m          record;
  v_total      bigint := 0;
  v_alloc      bigint := 0;
  v_res        jsonb := '{}'::jsonb;
  v_paid       jsonb := '{}'::jsonb;
  v_g          text;
  v_g2         text;
  v_a          bigint;
  v_reason     text;
  v_problem    bigint;
  v_missing    bigint;
  v_goal_name  text;
  v_to_name    text;
  v_prob_name  text;
  v_tail       text;
begin
  for v_m in
    select mv.id, mv.kind, mv.amount_cents, mv.date, mv.goal_id, mv.to_goal_id, mv.is_initial
      from rumbo.movements mv
     where mv.space_id = p_space_id and mv.status = 'valid'
     order by mv.order_key, mv.id
  loop
    v_a := v_m.amount_cents;
    v_g := v_m.goal_id::text;
    v_g2 := v_m.to_goal_id::text;
    case v_m.kind
      when 'deposit' then
        v_total := v_total + v_a;
      when 'deposit_to_goal' then
        v_total := v_total + v_a;
        v_res := v_res || jsonb_build_object(v_g, coalesce((v_res ->> v_g)::bigint, 0) + v_a);
        v_alloc := v_alloc + v_a;
      when 'allocate' then
        v_res := v_res || jsonb_build_object(v_g, coalesce((v_res ->> v_g)::bigint, 0) + v_a);
        v_alloc := v_alloc + v_a;
      when 'release' then
        v_res := v_res || jsonb_build_object(v_g, coalesce((v_res ->> v_g)::bigint, 0) - v_a);
        v_alloc := v_alloc - v_a;
      when 'transfer' then
        v_res := v_res || jsonb_build_object(v_g, coalesce((v_res ->> v_g)::bigint, 0) - v_a);
        v_res := v_res || jsonb_build_object(v_g2, coalesce((v_res ->> v_g2)::bigint, 0) + v_a);
      when 'payment' then
        v_res := v_res || jsonb_build_object(v_g, coalesce((v_res ->> v_g)::bigint, 0) - v_a);
        v_paid := v_paid || jsonb_build_object(v_g, coalesce((v_paid ->> v_g)::bigint, 0) + v_a);
        v_alloc := v_alloc - v_a;
        v_total := v_total - v_a;
      when 'withdrawal' then
        v_total := v_total - v_a;
    end case;

    v_reason := null;
    if v_g is not null and (v_res ->> v_g)::bigint < 0 then
      v_reason := 'reserve';
      v_problem := v_m.goal_id;
      v_missing := -(v_res ->> v_g)::bigint;
    elsif v_g2 is not null and (v_res ->> v_g2)::bigint < 0 then
      v_reason := 'reserve';
      v_problem := v_m.to_goal_id;
      v_missing := -(v_res ->> v_g2)::bigint;
    elsif v_total - v_alloc < 0 then
      v_reason := 'available';
      v_problem := null;
      v_missing := -(v_total - v_alloc);
    elsif v_total < 0 then
      v_reason := 'total';
      v_problem := null;
      v_missing := -v_total;
    end if;

    if v_reason is not null then
      select g.name into v_goal_name from rumbo.goals g where g.id = v_m.goal_id;
      select g.name into v_to_name from rumbo.goals g where g.id = v_m.to_goal_id;
      select g.name into v_prob_name from rumbo.goals g where g.id = v_problem;
      if v_reason = 'reserve' then
        v_tail := format('superaría lo reservado en %s en %s', rumbo.goal_label(v_prob_name), rumbo.fmt_eur(v_missing));
      elsif v_reason = 'available' then
        v_tail := format('superaría el dinero disponible en %s', rumbo.fmt_eur(v_missing));
      else
        v_tail := format('dejaría los ahorros totales en negativo por %s', rumbo.fmt_eur(v_missing));
      end if;
      perform rumbo.fail(
        'ledger_conflict',
        format('Con este cambio, %s %s. Corrige o anula antes ese movimiento.',
               rumbo.describe_movement(v_m.kind, v_m.amount_cents, v_m.date, v_m.is_initial, v_goal_name, v_to_name),
               v_tail),
        null,
        jsonb_build_object(
          'movement_id', v_m.id,
          'date', to_char(v_m.date, 'YYYY-MM-DD'),
          'kind', v_m.kind,
          'goal_id', v_m.goal_id,
          'goal_name', v_goal_name,
          'to_goal_id', v_m.to_goal_id,
          'to_goal_name', v_to_name,
          'amount_cents', v_m.amount_cents,
          'reason', v_reason,
          'problem_goal_id', v_problem,
          'shortfall_cents', v_missing));
    end if;
  end loop;

  return jsonb_build_object(
    'total_cents', v_total,
    'allocated_cents', v_alloc,
    'available_cents', v_total - v_alloc,
    'reserves', v_res,
    'paid', v_paid);
end
$$;

create or replace function rumbo.savings_json(p_state jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'total_cents', p_state -> 'total_cents',
    'allocated_cents', p_state -> 'allocated_cents',
    'available_cents', p_state -> 'available_cents')
$$;

-- Inserta un movimiento válido. order_key por defecto = su propio id.
create or replace function rumbo.insert_movement(
  p_space_id bigint, p_kind text, p_amount bigint, p_date date, p_attribution text, p_note text,
  p_goal_id bigint, p_to_goal_id bigint, p_is_initial boolean, p_group_id text,
  p_order_key bigint, p_corrects_id bigint)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_id     bigint;
  v_demo   boolean;
  v_count  int;
  v_max    int;
begin
  -- Límite de movimientos por espacio: acota el almacenamiento y el coste del
  -- replay (que recorre el libro completo en cada operación con dinero).
  select s.is_demo into v_demo from rumbo.spaces s where s.id = p_space_id;
  v_max := case when coalesce(v_demo, false) then 1000 else 5000 end;
  select count(*)::int into v_count from rumbo.movements mv where mv.space_id = p_space_id;
  if v_count >= v_max then
    perform rumbo.fail('limit_reached',
      format('Este espacio ya tiene el máximo de movimientos permitidos (%s).', v_max),
      null, jsonb_build_object('max_movements', v_max));
  end if;
  insert into rumbo.movements (space_id, kind, amount_cents, date, attribution, note, goal_id, to_goal_id,
                              is_initial, group_id, status, order_key, corrects_id)
  values (p_space_id, p_kind, p_amount, p_date, p_attribution, coalesce(p_note, ''), p_goal_id, p_to_goal_id,
          coalesce(p_is_initial, false), p_group_id, 'valid', 0, p_corrects_id)
  returning id into v_id;
  update rumbo.movements mv set order_key = coalesce(p_order_key, v_id) where mv.id = v_id;
  return v_id;
end
$$;

-- -----------------------------------------------------------------------------
-- Serialización (forma idéntica a la API v1)
-- -----------------------------------------------------------------------------

create or replace function rumbo.space_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select jsonb_build_object(
      'id', s.id, 'name_a', s.name_a, 'name_b', s.name_b, 'is_demo', s.is_demo,
      'created_at', rumbo.ts(s.created_at))
    from rumbo.spaces s where s.id = p_space_id);
end
$$;

create or replace function rumbo.tabs_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', t.id, 'name', t.name, 'position', t.position,
             'goal_count', (select count(*) from rumbo.goals g where g.tab_id = t.id),
             'created_at', rumbo.ts(t.created_at), 'updated_at', rumbo.ts(t.updated_at))
           order by t.position, t.id), '[]'::jsonb)
    from rumbo.tabs t where t.space_id = p_space_id);
end
$$;

create or replace function rumbo.tab_json(p_tab_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select jsonb_build_object(
             'id', t.id, 'name', t.name, 'position', t.position,
             'goal_count', (select count(*) from rumbo.goals g where g.tab_id = t.id),
             'created_at', rumbo.ts(t.created_at), 'updated_at', rumbo.ts(t.updated_at))
    from rumbo.tabs t where t.id = p_tab_id);
end
$$;

create or replace function rumbo.task_json(p_task_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select jsonb_build_object(
             'id', t.id, 'goal_id', t.goal_id, 'title', t.title, 'done', t.done,
             'assignee', t.assignee, 'due_date', to_char(t.due_date, 'YYYY-MM-DD'), 'note', t.note,
             'position', t.position, 'created_at', rumbo.ts(t.created_at),
             'updated_at', rumbo.ts(t.updated_at), 'completed_at', rumbo.ts(t.completed_at))
    from rumbo.tasks t where t.id = p_task_id);
end
$$;

create or replace function rumbo.tasks_json(p_goal_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(rumbo.task_json(t.id) order by t.position, t.id), '[]'::jsonb)
    from rumbo.tasks t where t.goal_id = p_goal_id);
end
$$;

-- Movimientos del espacio (todos, o los de p_ids), más recientes primero.
create or replace function rumbo.movements_json(p_space_id bigint, p_ids bigint[] default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', mv.id, 'kind', mv.kind, 'amount_cents', mv.amount_cents,
             'date', to_char(mv.date, 'YYYY-MM-DD'), 'attribution', mv.attribution, 'note', mv.note,
             'goal_id', mv.goal_id, 'to_goal_id', mv.to_goal_id, 'is_initial', mv.is_initial,
             'group_id', mv.group_id, 'status', mv.status, 'order_key', mv.order_key,
             'corrects_id', mv.corrects_id, 'replaced_by_id', mv.replaced_by_id,
             'void_reason', mv.void_reason, 'voided_at', rumbo.ts(mv.voided_at),
             'created_at', rumbo.ts(mv.created_at),
             'goal_name', g1.name, 'to_goal_name', g2.name)
           order by mv.id desc), '[]'::jsonb)
    from rumbo.movements mv
    left join rumbo.goals g1 on g1.id = mv.goal_id
    left join rumbo.goals g2 on g2.id = mv.to_goal_id
    where mv.space_id = p_space_id
      and (p_ids is null or mv.id = any (p_ids)));
end
$$;

-- Objetivo con partidas, tareas y bloque «computed» (§4).
create or replace function rumbo.goal_json(p_goal_id bigint, p_state jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_g            rumbo.goals%rowtype;
  v_items        jsonb;
  v_items_sum    bigint;
  v_items_count  int;
  v_tasks        jsonb;
  v_tasks_total  int;
  v_tasks_done   int;
  v_tasks_last   timestamptz;
  v_has_mov      boolean;
  v_mov_last     timestamptz;
  v_target       bigint;
  v_reserved     bigint;
  v_paid         bigint;
  v_covered      bigint;
  v_percent      float8;
  v_funding      text;
  v_last         timestamptz;
begin
  select * into v_g from rumbo.goals g where g.id = p_goal_id;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'label', b.label, 'amount_cents', b.amount_cents, 'position', b.position)
         order by b.position, b.id), '[]'::jsonb),
         coalesce(sum(b.amount_cents), 0)::bigint,
         count(*)::int
    into v_items, v_items_sum, v_items_count
    from rumbo.budget_items b where b.goal_id = p_goal_id;

  select count(*)::int, (count(*) filter (where t.done))::int, max(t.updated_at)
    into v_tasks_total, v_tasks_done, v_tasks_last
    from rumbo.tasks t where t.goal_id = p_goal_id;
  v_tasks := rumbo.tasks_json(p_goal_id);

  select count(*) > 0, max(mv.created_at)
    into v_has_mov, v_mov_last
    from rumbo.movements mv
   where mv.space_id = v_g.space_id and (mv.goal_id = p_goal_id or mv.to_goal_id = p_goal_id);

  v_target := case when v_items_count > 0 then v_items_sum else v_g.target_cents end;
  v_reserved := coalesce((p_state -> 'reserves' ->> p_goal_id::text)::bigint, 0);
  v_paid := coalesce((p_state -> 'paid' ->> p_goal_id::text)::bigint, 0);
  v_covered := v_reserved + v_paid;
  v_percent := case when v_target > 0 then (v_covered::float8 * 100) / v_target::float8 else 0 end;
  v_funding := case when v_covered = 0 then 'none' when v_covered < v_target then 'progress' else 'funded' end;
  v_last := greatest(v_g.updated_at, v_g.last_activity_at, v_tasks_last, v_mov_last);

  return jsonb_build_object(
    'id', v_g.id, 'tab_id', v_g.tab_id, 'name', v_g.name, 'description', v_g.description,
    'target_cents', v_g.target_cents, 'beneficiary', v_g.beneficiary, 'priority', v_g.priority,
    'desired_date', to_char(v_g.desired_date, 'YYYY-MM-DD'), 'notes', v_g.notes, 'status', v_g.status,
    'created_at', rumbo.ts(v_g.created_at), 'updated_at', rumbo.ts(v_g.updated_at),
    'last_activity_at', rumbo.ts(v_last), 'status_changed_at', rumbo.ts(v_g.status_changed_at),
    'budget_items', v_items,
    'tasks', v_tasks,
    'computed', jsonb_build_object(
      'target_cents', v_target,
      'reserved_cents', v_reserved,
      'paid_cents', v_paid,
      'covered_cents', v_covered,
      'pending_cents', greatest(0, v_target - v_covered),
      'surplus_cents', greatest(0, v_covered - v_target),
      'percent', v_percent,
      'percent_capped', least(100::float8, v_percent),
      'funding_status', v_funding,
      'tasks_total', v_tasks_total,
      'tasks_done', v_tasks_done,
      'tasks_percent', case when v_tasks_total > 0
                            then (v_tasks_done::float8 * 100) / v_tasks_total::float8 end,
      'ready_to_complete', v_g.status in ('active', 'paused') and v_funding = 'funded'
                           and (v_tasks_total = 0 or v_tasks_done = v_tasks_total),
      'last_activity_at', rumbo.ts(v_last),
      'has_movements', v_has_mov));
end
$$;

create or replace function rumbo.goal_current(p_goal_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return rumbo.goal_json(p_goal_id, rumbo.replay((select g.space_id from rumbo.goals g where g.id = p_goal_id)));
end
$$;

-- Contrato con sus firmas. content_hash: en borrador se calcula al vuelo (el
-- cliente lo devuelve al firmar); desde la primera firma es la huella guardada.
-- integrity_ok (null en borrador): la huella guardada coincide con el contenido
-- actual, todas las firmas llevan esa huella y las firmas cuadran con el estado.
create or replace function rumbo.contract_json(p_contract_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_c       rumbo.contracts%rowtype;
  v_hash    text;
  v_sigs    jsonb;
  v_n_sign  int;
  v_n_resc  int;
  v_n_bad   int;
  v_ok      boolean;
begin
  select * into v_c from rumbo.contracts c where c.id = p_contract_id;
  if not found then
    return null;
  end if;
  v_hash := rumbo.contract_hash(v_c.title, v_c.template, v_c.place, v_c.party_a_name, v_c.party_b_name,
                                v_c.effective_date, v_c.end_date, v_c.intro, v_c.clauses, v_c.doc_format);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'signer', s.signer, 'purpose', s.purpose, 'typed_name', s.typed_name,
           'signature_svg', s.signature_svg, 'content_hash', s.content_hash, 'signed_at', rumbo.ts(s.signed_at))
         order by s.signed_at, s.id), '[]'::jsonb),
         (count(*) filter (where s.purpose = 'sign'))::int,
         (count(*) filter (where s.purpose = 'rescind'))::int,
         (count(*) filter (where s.content_hash is distinct from v_c.content_hash))::int
    into v_sigs, v_n_sign, v_n_resc, v_n_bad
    from rumbo.contract_signatures s where s.contract_id = p_contract_id;
  if v_c.status <> 'draft' then
    v_ok := coalesce(v_c.content_hash = v_hash and v_n_bad = 0 and case v_c.status
              when 'signing' then v_n_sign = 1 and v_n_resc = 0
              when 'signed' then v_n_sign = 2 and v_n_resc <= 1
              else v_n_sign = 2 and v_n_resc = 2 end, false);
  end if;
  return jsonb_build_object(
    'id', v_c.id, 'title', v_c.title, 'template', v_c.template, 'doc_format', v_c.doc_format, 'place', v_c.place,
    'party_a_name', v_c.party_a_name, 'party_b_name', v_c.party_b_name,
    'effective_date', to_char(v_c.effective_date, 'YYYY-MM-DD'), 'end_date', to_char(v_c.end_date, 'YYYY-MM-DD'),
    'intro', v_c.intro, 'clauses', v_c.clauses, 'status', v_c.status,
    'content_hash', coalesce(v_c.content_hash, v_hash), 'integrity_ok', v_ok,
    'created_at', rumbo.ts(v_c.created_at), 'updated_at', rumbo.ts(v_c.updated_at),
    'signed_at', rumbo.ts(v_c.signed_at), 'rescinded_at', rumbo.ts(v_c.rescinded_at),
    'signatures', v_sigs);
end
$$;

-- Contratos del espacio, más recientes primero.
create or replace function rumbo.contracts_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(rumbo.contract_json(c.id) order by c.id desc), '[]'::jsonb)
    from rumbo.contracts c where c.space_id = p_space_id);
end
$$;

create or replace function rumbo.event_obj(e rumbo.events)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id, 'title', e.title,
    'start_date', to_char(e.start_date, 'YYYY-MM-DD'), 'end_date', to_char(e.end_date, 'YYYY-MM-DD'),
    'all_day', e.all_day,
    'start_time', to_char(e.start_time, 'HH24:MI'), 'end_time', to_char(e.end_time, 'HH24:MI'),
    'place', e.place, 'url', e.url, 'notes', e.notes, 'category', e.category, 'who', e.who,
    'repeat', e.repeat, 'repeat_until', to_char(e.repeat_until, 'YYYY-MM-DD'),
    'created_at', rumbo.ts(e.created_at), 'updated_at', rumbo.ts(e.updated_at))
$$;

create or replace function rumbo.event_json(p_event_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (select rumbo.event_obj(e) from rumbo.events e where e.id = p_event_id);
end
$$;

-- Planes del espacio en orden cronológico (los de todo el día, primero).
create or replace function rumbo.events_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(rumbo.event_obj(e) order by e.start_date, e.start_time nulls first, e.id), '[]'::jsonb)
    from rumbo.events e where e.space_id = p_space_id);
end
$$;

-- Limitación conocida: sin cuentas, el servidor no sabe qué persona pregunta,
-- así que reserved_by y reserved_at llegan a los dos dispositivos (también al
-- de quien tiene la lista). Es la interfaz la que los oculta a esa persona
-- (js/gifts-utils.js, forViewer); quien mire el tráfico de red con las
-- herramientas del navegador puede verlos.
create or replace function rumbo.gift_obj(g rumbo.gifts)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id, 'owner', g.owner, 'name', g.name, 'category', g.category,
    'brand', g.brand, 'store', g.store, 'size', g.size, 'color', g.color,
    'price_cents', g.price_cents, 'url', g.url, 'notes', g.notes, 'priority', g.priority,
    'status', g.status, 'reserved_by', g.reserved_by,
    'reserved_at', rumbo.ts(g.reserved_at), 'received_at', rumbo.ts(g.received_at),
    'created_at', rumbo.ts(g.created_at), 'updated_at', rumbo.ts(g.updated_at))
$$;

create or replace function rumbo.gift_json(p_gift_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (select rumbo.gift_obj(g) from rumbo.gifts g where g.id = p_gift_id);
end
$$;

-- Regalos del espacio: primero la lista de A y luego la de B, por orden de alta.
create or replace function rumbo.gifts_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  return (
    select coalesce(jsonb_agg(rumbo.gift_obj(g) order by g.owner, g.id), '[]'::jsonb)
    from rumbo.gifts g where g.space_id = p_space_id);
end
$$;

-- Tallas con todas las claves admitidas ('' si no se ha indicado).
create or replace function rumbo.gift_sizes_json(p_sizes jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_object_agg(k.key, coalesce(p_sizes ->> k.key, ''))
    from unnest(rumbo.gift_size_keys()) as k(key)
$$;

-- Perfil de regalos de una persona; si aún no se ha guardado, valores vacíos
-- y updated_at null.
create or replace function rumbo.gift_profile_json(p_space_id bigint, p_person text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_p  rumbo.gift_profiles%rowtype;
begin
  select * into v_p from rumbo.gift_profiles gp where gp.space_id = p_space_id and gp.person = p_person;
  return jsonb_build_object(
    'person', p_person,
    'sizes', rumbo.gift_sizes_json(coalesce(v_p.sizes, '{}'::jsonb)),
    'favorite_colors', coalesce(v_p.favorite_colors, ''),
    'favorite_brands', coalesce(v_p.favorite_brands, ''),
    'likes', coalesce(v_p.likes, ''),
    'dislikes', coalesce(v_p.dislikes, ''),
    'updated_at', rumbo.ts(v_p.updated_at));
end
$$;

create or replace function rumbo.gift_profiles_json(p_space_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('a', rumbo.gift_profile_json(p_space_id, 'a'),
                            'b', rumbo.gift_profile_json(p_space_id, 'b'))
$$;

-- Estado completo del espacio (forma de GET /api/state en v1).
create or replace function rumbo.state_json(p_space_id bigint)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_state    jsonb;
  v_goals    jsonb;
  v_summary  jsonb;
  v_rev      bigint;
begin
  v_state := rumbo.replay(p_space_id);
  select coalesce(jsonb_agg(rumbo.goal_json(g.id, v_state) order by g.id), '[]'::jsonb)
    into v_goals
    from rumbo.goals g where g.space_id = p_space_id;

  select jsonb_build_object(
           'active_count', count(*),
           'active_target_cents', coalesce(sum(q.target), 0)::bigint,
           'active_covered_capped_cents', coalesce(sum(least(q.covered, q.target)), 0)::bigint,
           'active_pending_cents', coalesce(sum(q.pending), 0)::bigint,
           'active_percent', case when count(*) > 0 and sum(q.target) > 0
                                  then (sum(least(q.covered, q.target))::float8 * 100) / sum(q.target)::float8 end)
    into v_summary
    from (select (x.val -> 'computed' ->> 'target_cents')::bigint as target,
                 (x.val -> 'computed' ->> 'covered_cents')::bigint as covered,
                 (x.val -> 'computed' ->> 'pending_cents')::bigint as pending
            from jsonb_array_elements(v_goals) as x(val)
           where x.val ->> 'status' = 'active') q;

  select s.rev into v_rev from rumbo.spaces s where s.id = p_space_id;

  return jsonb_build_object(
    'rev', v_rev,
    'space', rumbo.space_json(p_space_id),
    'tabs', rumbo.tabs_json(p_space_id),
    'goals', v_goals,
    'savings', rumbo.savings_json(v_state),
    'summary', v_summary,
    'movements', rumbo.movements_json(p_space_id, null),
    'contracts', rumbo.contracts_json(p_space_id),
    'events', rumbo.events_json(p_space_id),
    'gifts', rumbo.gifts_json(p_space_id),
    'gift_profiles', rumbo.gift_profiles_json(p_space_id));
end
$$;

-- -----------------------------------------------------------------------------
-- Acceso
-- -----------------------------------------------------------------------------

-- Una demo caduca a las 24 h: desde entonces su enlace deja de funcionar
-- aunque la fila aún no se haya purgado.
create or replace function rumbo.demo_expired(p_is_demo boolean, p_created_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(p_is_demo, false) and p_created_at < now() - interval '24 hours'
$$;

create or replace function rumbo.space_id_by_secret(p_secret text)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not rumbo.valid_secret(p_secret) then
    perform rumbo.fail('unauthorized', 'Este enlace no es válido o ha sido regenerado.');
  end if;
  select s.id into v_id from rumbo.spaces s
   where s.token_hash = rumbo.secret_hash(p_secret) and not rumbo.demo_expired(s.is_demo, s.created_at);
  if not found then
    perform rumbo.fail('unauthorized', 'Este enlace no es válido o ha sido regenerado.');
  end if;
  return v_id;
end
$$;

-- -----------------------------------------------------------------------------
-- Acciones (todas reciben el id del espacio ya autenticado y bloqueado)
-- -----------------------------------------------------------------------------

create or replace function rumbo.conflict_message()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'Este dato cambió en otro dispositivo. Hemos cargado la versión actual; revisa y vuelve a guardar.'::text
$$;

-- --- Espacio ---------------------------------------------------------------

create or replace function rumbo.a_set_names(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_cur  jsonb;
  v_cas  jsonb;
  v_upd  jsonb;
begin
  select jsonb_build_object('name_a', s.name_a, 'name_b', s.name_b)
    into v_cur from rumbo.spaces s where s.id = p_space_id;
  v_cas := rumbo.cas(p, v_cur, '{"name_a": "text:0:40", "name_b": "text:0:40"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.space_json(p_space_id));
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd <> '{}'::jsonb then
    update rumbo.spaces s set
      name_a = case when v_upd ? 'name_a' then v_upd ->> 'name_a' else s.name_a end,
      name_b = case when v_upd ? 'name_b' then v_upd ->> 'name_b' else s.name_b end
    where s.id = p_space_id;
  end if;
  return jsonb_build_object('space', rumbo.space_json(p_space_id));
end
$$;

create or replace function rumbo.a_regenerate_link(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_secret  jsonb := p -> 'new_secret';
  v_hash    text;
begin
  if v_secret is null or jsonb_typeof(v_secret) <> 'string' or not rumbo.valid_secret(v_secret #>> '{}') then
    perform rumbo.require_valid(jsonb_build_object('new_secret', 'El nuevo enlace no es válido.'));
  end if;
  v_hash := rumbo.secret_hash(v_secret #>> '{}');
  if exists (select 1 from rumbo.spaces s where s.token_hash = v_hash) then
    perform rumbo.require_valid(jsonb_build_object('new_secret', 'Ese enlace ya está en uso. Genera otro.'));
  end if;
  update rumbo.spaces s set token_hash = v_hash where s.id = p_space_id;
  return jsonb_build_object('ok', true);
end
$$;

-- --- Pestañas --------------------------------------------------------------

create or replace function rumbo.tab_name_taken(p_space_id bigint, p_name text, p_exclude bigint)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  return exists (
    select 1 from rumbo.tabs t
     where t.space_id = p_space_id and lower(t.name) = lower(p_name)
       and (p_exclude is null or t.id <> p_exclude));
end
$$;

create or replace function rumbo.a_create_tab(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r     jsonb := rumbo.parse_obj(p, '{"name": "text:1:40!"}'::jsonb);
  v_name  text;
  v_count int;
  v_max   int;
  v_id    bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_name := v_r -> 'values' ->> 'name';
  if rumbo.tab_name_taken(p_space_id, v_name, null) then
    perform rumbo.require_valid(jsonb_build_object('name', 'Ya existe una pestaña con ese nombre.'));
  end if;
  select count(*)::int, coalesce(max(t.position), -1) into v_count, v_max
    from rumbo.tabs t where t.space_id = p_space_id;
  if v_count >= 50 then
    perform rumbo.require_valid(jsonb_build_object('name', 'Como máximo puede haber 50 pestañas.'));
  end if;
  insert into rumbo.tabs (space_id, name, position) values (p_space_id, v_name, v_max + 1)
  returning id into v_id;
  return jsonb_build_object('tab', rumbo.tab_json(v_id));
end
$$;

create or replace function rumbo.a_rename_tab(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r    jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id   bigint;
  v_cur  jsonb;
  v_cas  jsonb;
  v_upd  jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select jsonb_build_object('name', t.name) into v_cur
    from rumbo.tabs t where t.id = v_id and t.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Esta pestaña ya no existe.');
  end if;
  v_cas := rumbo.cas(p, v_cur, '{"name": "text:1:40"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.tab_json(v_id));
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd ? 'name' then
    if rumbo.tab_name_taken(p_space_id, v_upd ->> 'name', v_id) then
      perform rumbo.require_valid(jsonb_build_object('name', 'Ya existe una pestaña con ese nombre.'));
    end if;
    update rumbo.tabs t set name = v_upd ->> 'name', updated_at = now() where t.id = v_id;
  end if;
  return jsonb_build_object('tab', rumbo.tab_json(v_id));
end
$$;

create or replace function rumbo.a_reorder_tabs(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_order    bigint[] := rumbo.parse_id_list(p -> 'order');
  v_current  bigint[];
begin
  select coalesce(array_agg(t.id order by t.id), '{}'::bigint[]) into v_current
    from rumbo.tabs t where t.space_id = p_space_id;
  if cardinality(v_order) <> (select count(distinct u.x) from unnest(v_order) as u(x))
     or (select coalesce(array_agg(u.x order by u.x), '{}'::bigint[]) from unnest(v_order) as u(x)) <> v_current then
    perform rumbo.fail('conflict', rumbo.conflict_message(), null, null,
                      jsonb_build_object('tabs', rumbo.tabs_json(p_space_id)));
  end if;
  update rumbo.tabs t set position = (o.idx - 1)::int, updated_at = now()
    from unnest(v_order) with ordinality as o(tab_id, idx)
   where t.id = o.tab_id and t.space_id = p_space_id;
  return jsonb_build_object('tabs', rumbo.tabs_json(p_space_id));
end
$$;

create or replace function rumbo.a_delete_tab(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{"id": "id!", "move_to_tab_id": "id?"}'::jsonb);
  v_id       bigint;
  v_move_to  bigint;
  v_count    int;
  v_moved    int := 0;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_move_to := (v_r -> 'values' ->> 'move_to_tab_id')::bigint;
  perform 1 from rumbo.tabs t where t.id = v_id and t.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Esta pestaña ya no existe.');
  end if;
  if v_move_to is not null
     and (v_move_to = v_id
          or not exists (select 1 from rumbo.tabs t where t.id = v_move_to and t.space_id = p_space_id)) then
    perform rumbo.require_valid(jsonb_build_object('move_to_tab_id', 'Elige otra pestaña existente como destino.'));
  end if;
  select count(*)::int into v_count from rumbo.goals g where g.tab_id = v_id;
  if v_count > 0 then
    if v_move_to is null then
      perform rumbo.fail('tab_has_goals',
                        'Esta pestaña tiene objetivos. Elige a qué pestaña moverlos antes de eliminarla.',
                        null, jsonb_build_object('goal_count', v_count));
    end if;
    update rumbo.goals g set tab_id = v_move_to, updated_at = now() where g.tab_id = v_id;
    get diagnostics v_moved = row_count;
  end if;
  delete from rumbo.tabs t where t.id = v_id;
  update rumbo.tabs t set position = (q.rn - 1)::int
    from (select t2.id, row_number() over (order by t2.position, t2.id) as rn
            from rumbo.tabs t2 where t2.space_id = p_space_id) q
   where t.id = q.id;
  return jsonb_build_object('deleted_tab_id', v_id, 'moved_goal_count', v_moved,
                            'tabs', rumbo.tabs_json(p_space_id));
end
$$;

-- --- Objetivos -------------------------------------------------------------

create or replace function rumbo.a_create_goal(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{
                 "tab_id": "id!", "name": "text:1:80!",
                 "beneficiary": "enum:both|a|b", "priority": "enum:high|medium|low",
                 "description": "text:0:200", "desired_date": "date?", "notes": "text:0:2000",
                 "target_cents": "amount?"}'::jsonb);
  v_vals    jsonb := v_r -> 'values';
  v_errors  jsonb := v_r -> 'errors';
  v_items   jsonb;
  v_tasks   jsonb := '[]'::jsonb;
  v_task    jsonb;
  v_idx     bigint;
  v_tr      jsonb;
  v_target  bigint;
  v_count   int;
  v_id      bigint;
begin
  v_items := rumbo.parse_items(p -> 'budget_items', 'budget_items');
  v_errors := v_errors || (v_items -> 'errors');
  v_items := v_items -> 'items';

  v_target := (v_vals ->> 'target_cents')::bigint;
  if v_target is null and jsonb_array_length(v_items) = 0 and not (v_errors ? 'target_cents')
     and not (v_errors ? 'budget_items') then
    v_errors := v_errors || jsonb_build_object('target_cents', 'Indica la meta o un desglose del presupuesto.');
  end if;

  if p ? 'tasks' and jsonb_typeof(p -> 'tasks') <> 'null' then
    if jsonb_typeof(p -> 'tasks') <> 'array' or jsonb_array_length(p -> 'tasks') > 200 then
      v_errors := v_errors || jsonb_build_object('tasks', 'Lista de pasos no válida.');
    else
      for v_task, v_idx in select e.val, e.idx from jsonb_array_elements(p -> 'tasks') with ordinality as e(val, idx) loop
        if jsonb_typeof(v_task) <> 'object' then
          v_errors := v_errors || jsonb_build_object(format('tasks.%s', v_idx - 1), 'Paso no válido.');
          continue;
        end if;
        v_tr := rumbo.parse_field('text:1:120', coalesce(v_task -> 'title', 'null'::jsonb));
        if v_tr ? 'e' then
          v_errors := v_errors || jsonb_build_object(format('tasks.%s.title', v_idx - 1), v_tr -> 'e');
        else
          v_tasks := v_tasks || jsonb_build_array(v_tr -> 'v');
        end if;
      end loop;
    end if;
  end if;

  if v_vals ? 'tab_id' and not exists (
       select 1 from rumbo.tabs t where t.id = (v_vals ->> 'tab_id')::bigint and t.space_id = p_space_id) then
    v_errors := v_errors || jsonb_build_object('tab_id', 'La pestaña no existe.');
  end if;
  perform rumbo.require_valid(v_errors);

  select count(*)::int into v_count from rumbo.goals g where g.space_id = p_space_id;
  if v_count >= 500 then
    perform rumbo.require_valid(jsonb_build_object('name', 'Como máximo puede haber 500 objetivos.'));
  end if;
  if jsonb_array_length(v_tasks) > 0 and (select count(*) from rumbo.tasks t join rumbo.goals g on g.id = t.goal_id
       where g.space_id = p_space_id) + jsonb_array_length(v_tasks) > 5000 then
    perform rumbo.require_valid(jsonb_build_object('tasks', 'Como máximo puede haber 5000 tareas en el espacio.'));
  end if;

  if jsonb_array_length(v_items) > 0 then
    -- Con partidas, la meta es su suma (la meta manual se ignora).
    select sum((e.val ->> 'amount_cents')::bigint)::bigint into v_target
      from jsonb_array_elements(v_items) as e(val);
  end if;

  insert into rumbo.goals (space_id, tab_id, name, description, target_cents, beneficiary, priority,
                          desired_date, notes)
  values (p_space_id, (v_vals ->> 'tab_id')::bigint, v_vals ->> 'name',
          coalesce(v_vals ->> 'description', ''), v_target,
          coalesce(v_vals ->> 'beneficiary', 'both'), coalesce(v_vals ->> 'priority', 'medium'),
          (v_vals ->> 'desired_date')::date, coalesce(v_vals ->> 'notes', ''))
  returning id into v_id;

  insert into rumbo.budget_items (goal_id, label, amount_cents, position)
  select v_id, e.val ->> 'label', (e.val ->> 'amount_cents')::bigint, (e.idx - 1)::int
    from jsonb_array_elements(v_items) with ordinality as e(val, idx);

  insert into rumbo.tasks (goal_id, title, position)
  select v_id, e.val #>> '{}', (e.idx - 1)::int
    from jsonb_array_elements(v_tasks) with ordinality as e(val, idx);

  return jsonb_build_object('goal', rumbo.goal_current(v_id));
end
$$;

create or replace function rumbo.a_update_goal(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{"id": "id!", "release_reserve": "bool"}'::jsonb);
  v_id       bigint;
  v_release  boolean;
  v_cur      jsonb;
  v_cas      jsonb;
  v_upd      jsonb;
  v_state    jsonb;
  v_reserved bigint;
  v_status   text;
  v_created  bigint[] := '{}'::bigint[];
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_release :=coalesce((v_r -> 'values' ->> 'release_reserve')::boolean, false);

  select jsonb_build_object(
           'name', g.name, 'description', g.description, 'target_cents', g.target_cents,
           'beneficiary', g.beneficiary, 'priority', g.priority,
           'desired_date', to_char(g.desired_date, 'YYYY-MM-DD'), 'notes', g.notes,
           'tab_id', g.tab_id, 'status', g.status)
    into v_cur
    from rumbo.goals g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este objetivo ya no existe.');
  end if;

  v_cas := rumbo.cas(p, v_cur, '{
      "name": "text:1:80", "description": "text:0:200", "target_cents": "amount",
      "beneficiary": "enum:both|a|b", "priority": "enum:high|medium|low",
      "desired_date": "date?", "notes": "text:0:2000", "tab_id": "id",
      "status": "enum:active|paused|done|archived"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.goal_current(v_id));
  end if;
  v_upd := v_cas -> 'updates';

  if v_upd ? 'tab_id' and not exists (
       select 1 from rumbo.tabs t where t.id = (v_upd ->> 'tab_id')::bigint and t.space_id = p_space_id) then
    perform rumbo.require_valid(jsonb_build_object('tab_id', 'La pestaña no existe.'));
  end if;
  -- Con desglose, la meta es siempre la suma de las partidas.
  if v_upd ? 'target_cents' and exists (select 1 from rumbo.budget_items b where b.goal_id = v_id) then
    perform rumbo.require_valid(jsonb_build_object('target_cents',
      'La meta es la suma del desglose; cámbiala con «Editar desglose».'));
  end if;

  if v_upd <> '{}'::jsonb then
    update rumbo.goals g set
      name = case when v_upd ? 'name' then v_upd ->> 'name' else g.name end,
      description = case when v_upd ? 'description' then v_upd ->> 'description' else g.description end,
      target_cents = case when v_upd ? 'target_cents' then (v_upd ->> 'target_cents')::bigint else g.target_cents end,
      beneficiary = case when v_upd ? 'beneficiary' then v_upd ->> 'beneficiary' else g.beneficiary end,
      priority = case when v_upd ? 'priority' then v_upd ->> 'priority' else g.priority end,
      desired_date = case when v_upd ? 'desired_date' then (v_upd ->> 'desired_date')::date else g.desired_date end,
      notes = case when v_upd ? 'notes' then v_upd ->> 'notes' else g.notes end,
      tab_id = case when v_upd ? 'tab_id' then (v_upd ->> 'tab_id')::bigint else g.tab_id end,
      status = case when v_upd ? 'status' then v_upd ->> 'status' else g.status end,
      status_changed_at = case when v_upd ? 'status' then now() else g.status_changed_at end,
      updated_at = now(),
      last_activity_at = now()
    where g.id = v_id;
  end if;

  -- Devolución de la reserva: se decide por el estado resultante, no por si el
  -- estado cambió en esta llamada. Si otro dispositivo ya archivó o cumplió el
  -- objetivo manteniendo la reserva, «Devolver al disponible» sigue liberándola.
  v_status := p -> 'changes' ->> 'status';
  if v_release and v_status in ('done', 'archived')
     and exists (select 1 from rumbo.goals g where g.id = v_id and g.status = v_status) then
    v_state := rumbo.replay(p_space_id);
    v_reserved := coalesce((v_state -> 'reserves' ->> v_id::text)::bigint, 0);
    if v_reserved > 0 then
      v_created := v_created || rumbo.insert_movement(
        p_space_id, 'release', v_reserved, rumbo.today(), null,
        case when v_status = 'done'
             then 'Reserva devuelta al disponible al marcar como cumplido'
             else 'Reserva devuelta al disponible al archivar' end,
        v_id, null, false, null, null, null);
    end if;
  end if;

  v_state := rumbo.replay(p_space_id);
  return jsonb_build_object(
    'goal', rumbo.goal_json(v_id, v_state),
    'movements', rumbo.movements_json(p_space_id, v_created),
    'savings', rumbo.savings_json(v_state));
end
$$;

create or replace function rumbo.a_set_budget(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{"goal_id": "id!", "target_cents": "amount?",
                                                  "base_target_cents": "amount?"}'::jsonb);
  v_id       bigint;
  v_errors   jsonb := v_r -> 'errors';
  v_items    jsonb;
  v_manual   bigint;
  v_current  jsonb;
  v_cur_sum  bigint;
  v_base     jsonb;
  v_base_raw jsonb := p -> 'base_items';
  v_el       jsonb;
  v_target   bigint;
  v_cur_tgt  bigint;
  v_base_tgt bigint;
begin
  if p -> 'items' is null or jsonb_typeof(p -> 'items') <> 'array' then
    v_errors := v_errors || jsonb_build_object('items', 'Debe ser una lista de partidas.');
  else
    v_items := rumbo.parse_items(p -> 'items', 'items');
    v_errors := v_errors || (v_items -> 'errors');
    v_items := v_items -> 'items';
  end if;
  perform rumbo.require_valid(v_errors);
  v_id := (v_r -> 'values' ->> 'goal_id')::bigint;
  v_manual := (v_r -> 'values' ->> 'target_cents')::bigint;

  v_base_tgt := (v_r -> 'values' ->> 'base_target_cents')::bigint;

  select g.target_cents into v_cur_tgt from rumbo.goals g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este objetivo ya no existe.');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'amount_cents', b.amount_cents)
                            order by b.position, b.id), '[]'::jsonb),
         coalesce(sum(b.amount_cents), 0)::bigint
    into v_current, v_cur_sum
    from rumbo.budget_items b where b.goal_id = v_id;

  if v_base_raw is not null and jsonb_typeof(v_base_raw) <> 'null' and v_current <> v_items then
    v_base := '[]'::jsonb;
    if jsonb_typeof(v_base_raw) = 'array' then
      for v_el in select e.val from jsonb_array_elements(v_base_raw) as e(val) loop
        if jsonb_typeof(v_el) = 'object' then
          v_base := v_base || jsonb_build_array(jsonb_build_object(
            'label', coalesce(rumbo.parse_field('text:0:1000', coalesce(v_el -> 'label', 'null'::jsonb)) -> 'v',
                              v_el -> 'label'),
            'amount_cents', v_el -> 'amount_cents'));
        else
          v_base := v_base || jsonb_build_array(v_el);
        end if;
      end loop;
    else
      v_base := v_base_raw;
    end if;
    if v_base <> v_current then
      perform rumbo.fail('conflict', rumbo.conflict_message(),
                        jsonb_build_object('items', 'Cambió en otro dispositivo.'), null, rumbo.goal_current(v_id));
    end if;
  end if;

  if jsonb_array_length(v_items) > 0 then
    select sum((e.val ->> 'amount_cents')::bigint)::bigint into v_target
      from jsonb_array_elements(v_items) as e(val);
  elsif jsonb_array_length(v_current) = 0 then
    -- Sin partidas antes ni después: la meta manual solo cambia con
    -- compare-and-set (base_target_cents). Sin base no se toca: el formulario
    -- de desglose puede llevar una meta manual oculta y desfasada.
    if v_manual is not null and v_manual <> v_cur_tgt and v_base_tgt is not null then
      if v_base_tgt <> v_cur_tgt then
        perform rumbo.fail('conflict', rumbo.conflict_message(),
                          jsonb_build_object('target_cents', 'Cambió en otro dispositivo.'), null,
                          rumbo.goal_current(v_id));
      end if;
      v_target := v_manual;
    end if;
  elsif v_manual is not null then
    v_target := v_manual;
  elsif v_cur_sum > 0 then
    v_target := v_cur_sum;  -- vuelta a meta manual: por defecto, la suma anterior
  end if;

  delete from rumbo.budget_items b where b.goal_id = v_id;
  insert into rumbo.budget_items (goal_id, label, amount_cents, position)
  select v_id, e.val ->> 'label', (e.val ->> 'amount_cents')::bigint, (e.idx - 1)::int
    from jsonb_array_elements(v_items) with ordinality as e(val, idx);
  update rumbo.goals g set
    target_cents = coalesce(v_target, g.target_cents),
    updated_at = now(),
    last_activity_at = now()
  where g.id = v_id;

  return jsonb_build_object('goal', rumbo.goal_current(v_id));
end
$$;

create or replace function rumbo.a_delete_goal(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r      jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id     bigint;
  v_count  int;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  perform 1 from rumbo.goals g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este objetivo ya no existe.');
  end if;
  select count(*)::int into v_count from rumbo.movements mv
   where mv.space_id = p_space_id and (mv.goal_id = v_id or mv.to_goal_id = v_id);
  if v_count > 0 then
    perform rumbo.fail('goal_has_movements',
                      'Este objetivo tiene movimientos de dinero y no se puede eliminar. Puedes archivarlo.',
                      null, jsonb_build_object('movement_count', v_count));
  end if;
  delete from rumbo.goals g where g.id = v_id;  -- partidas y tareas en cascada
  return jsonb_build_object('deleted_goal_id', v_id);
end
$$;

-- --- Tareas ----------------------------------------------------------------

create or replace function rumbo.a_create_task(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r      jsonb := rumbo.parse_obj(p, '{
               "goal_id": "id!", "title": "text:1:120!", "assignee": "enum?:a|b|both",
               "due_date": "date?", "note": "text:0:500"}'::jsonb);
  v_vals   jsonb := v_r -> 'values';
  v_goal   bigint;
  v_count  int;
  v_max    int;
  v_id     bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_goal := (v_vals ->> 'goal_id')::bigint;
  perform 1 from rumbo.goals g where g.id = v_goal and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este objetivo ya no existe.');
  end if;
  select count(*)::int, coalesce(max(t.position), -1) into v_count, v_max
    from rumbo.tasks t where t.goal_id = v_goal;
  if v_count >= 200 then
    perform rumbo.require_valid(jsonb_build_object('title', 'Como máximo 200 tareas por objetivo.'));
  end if;
  if (select count(*) from rumbo.tasks t join rumbo.goals g on g.id = t.goal_id
       where g.space_id = p_space_id) >= 5000 then
    perform rumbo.require_valid(jsonb_build_object('title', 'Como máximo puede haber 5000 tareas en el espacio.'));
  end if;
  insert into rumbo.tasks (goal_id, title, assignee, due_date, note, position)
  values (v_goal, v_vals ->> 'title', v_vals ->> 'assignee', (v_vals ->> 'due_date')::date,
          coalesce(v_vals ->> 'note', ''), v_max + 1)
  returning id into v_id;
  update rumbo.goals g set last_activity_at = now() where g.id = v_goal;
  return jsonb_build_object('task', rumbo.task_json(v_id));
end
$$;

create or replace function rumbo.a_update_task(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r     jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id    bigint;
  v_goal  bigint;
  v_cur   jsonb;
  v_cas   jsonb;
  v_upd   jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select t.goal_id,
         jsonb_build_object('title', t.title, 'done', t.done, 'assignee', t.assignee,
                            'due_date', to_char(t.due_date, 'YYYY-MM-DD'), 'note', t.note)
    into v_goal, v_cur
    from rumbo.tasks t join rumbo.goals g on g.id = t.goal_id
   where t.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Esta tarea ya no existe.');
  end if;
  v_cas := rumbo.cas(p, v_cur, '{
      "title": "text:1:120", "done": "bool", "assignee": "enum?:a|b|both",
      "due_date": "date?", "note": "text:0:500"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.task_json(v_id));
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd <> '{}'::jsonb then
    update rumbo.tasks t set
      title = case when v_upd ? 'title' then v_upd ->> 'title' else t.title end,
      done = case when v_upd ? 'done' then (v_upd ->> 'done')::boolean else t.done end,
      completed_at = case when v_upd ? 'done'
                          then case when (v_upd ->> 'done')::boolean then now() else null end
                          else t.completed_at end,
      assignee = case when v_upd ? 'assignee' then v_upd ->> 'assignee' else t.assignee end,
      due_date = case when v_upd ? 'due_date' then (v_upd ->> 'due_date')::date else t.due_date end,
      note = case when v_upd ? 'note' then v_upd ->> 'note' else t.note end,
      updated_at = now()
    where t.id = v_id;
    update rumbo.goals g set last_activity_at = now() where g.id = v_goal;
  end if;
  return jsonb_build_object('task', rumbo.task_json(v_id));
end
$$;

create or replace function rumbo.a_delete_task(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r     jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id    bigint;
  v_goal  bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select t.goal_id into v_goal
    from rumbo.tasks t join rumbo.goals g on g.id = t.goal_id
   where t.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Esta tarea ya no existe.');
  end if;
  delete from rumbo.tasks t where t.id = v_id;
  update rumbo.goals g set last_activity_at = now() where g.id = v_goal;
  return jsonb_build_object('deleted_task_id', v_id);
end
$$;

create or replace function rumbo.a_reorder_tasks(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{"goal_id": "id!"}'::jsonb);
  v_goal     bigint;
  v_order    bigint[];
  v_current  bigint[];
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_goal := (v_r -> 'values' ->> 'goal_id')::bigint;
  perform 1 from rumbo.goals g where g.id = v_goal and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este objetivo ya no existe.');
  end if;
  v_order := rumbo.parse_id_list(p -> 'order');
  select coalesce(array_agg(t.id order by t.id), '{}'::bigint[]) into v_current
    from rumbo.tasks t where t.goal_id = v_goal;
  if cardinality(v_order) <> (select count(distinct u.x) from unnest(v_order) as u(x))
     or (select coalesce(array_agg(u.x order by u.x), '{}'::bigint[]) from unnest(v_order) as u(x)) <> v_current then
    perform rumbo.fail('conflict', rumbo.conflict_message(), null, null,
                      jsonb_build_object('tasks', rumbo.tasks_json(v_goal)));
  end if;
  update rumbo.tasks t set position = (o.idx - 1)::int
    from unnest(v_order) with ordinality as o(task_id, idx)
   where t.id = o.task_id and t.goal_id = v_goal;
  update rumbo.goals g set last_activity_at = now() where g.id = v_goal;
  return jsonb_build_object('tasks', rumbo.tasks_json(v_goal));
end
$$;

-- --- Movimientos -----------------------------------------------------------

create or replace function rumbo.a_add_movement(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r          jsonb := rumbo.parse_obj(p, '{
                   "kind": "enum:deposit|deposit_to_goal|allocate|release|transfer|payment|withdrawal!",
                   "amount_cents": "amount!", "date": "date!", "attribution": "enum?:a|b|joint",
                   "note": "text:0:300", "goal_id": "id?", "to_goal_id": "id?",
                   "is_initial": "bool", "cover_shortfall": "bool"}'::jsonb);
  v_vals       jsonb := v_r -> 'values';
  v_errors     jsonb := v_r -> 'errors';
  v_kind       text := v_vals ->> 'kind';
  v_amount     bigint := (v_vals ->> 'amount_cents')::bigint;
  v_date       date := (v_vals ->> 'date')::date;
  v_attr       text := v_vals ->> 'attribution';
  v_note       text := coalesce(v_vals ->> 'note', '');
  v_goal       bigint := (v_vals ->> 'goal_id')::bigint;
  v_to         bigint := (v_vals ->> 'to_goal_id')::bigint;
  v_initial    boolean := coalesce((v_vals ->> 'is_initial')::boolean, false);
  v_cover      boolean := coalesce((v_vals ->> 'cover_shortfall')::boolean, false);
  v_state      jsonb;
  v_available  bigint;
  v_reserved   bigint;
  v_shortfall  bigint;
  v_goal_name  text;
  v_alloc_id   bigint;
  v_created    bigint[] := '{}'::bigint[];
begin
  if v_kind in ('deposit_to_goal', 'allocate', 'release', 'transfer', 'payment') then
    if not (v_errors ? 'goal_id') then
      if v_goal is null then
        v_errors := v_errors || jsonb_build_object('goal_id', 'Elige un objetivo.');
      elsif not exists (select 1 from rumbo.goals g where g.id = v_goal and g.space_id = p_space_id) then
        v_errors := v_errors || jsonb_build_object('goal_id', 'El objetivo no existe.');
      end if;
    end if;
  elsif v_kind is not null and v_goal is not null then
    v_errors := v_errors || jsonb_build_object('goal_id', 'Este tipo de movimiento no va asociado a un objetivo.');
  end if;
  if v_kind = 'transfer' then
    if not (v_errors ? 'to_goal_id') then
      if v_to is null then
        v_errors := v_errors || jsonb_build_object('to_goal_id', 'Elige el objetivo de destino.');
      elsif v_to = v_goal then
        v_errors := v_errors || jsonb_build_object('to_goal_id', 'El destino debe ser un objetivo distinto.');
      elsif not exists (select 1 from rumbo.goals g where g.id = v_to and g.space_id = p_space_id) then
        v_errors := v_errors || jsonb_build_object('to_goal_id', 'El objetivo de destino no existe.');
      end if;
    end if;
  elsif v_to is not null then
    v_errors := v_errors || jsonb_build_object('to_goal_id', 'Solo los traspasos tienen objetivo de destino.');
  end if;
  if v_initial and v_kind is distinct from 'deposit' then
    v_errors := v_errors || jsonb_build_object('is_initial',
                  'Solo un ahorro sin objetivo puede marcarse como ahorros iniciales.');
  end if;
  if v_cover and v_kind is distinct from 'payment' then
    v_errors := v_errors || jsonb_build_object('cover_shortfall', 'Solo se aplica a pagos.');
  end if;
  perform rumbo.require_valid(v_errors);

  v_state := rumbo.replay(p_space_id);
  v_available := (v_state ->> 'available_cents')::bigint;
  v_reserved := case when v_goal is null then 0
                     else coalesce((v_state -> 'reserves' ->> v_goal::text)::bigint, 0) end;
  select g.name into v_goal_name from rumbo.goals g where g.id = v_goal;

  if v_kind = 'allocate' and v_available < v_amount then
    perform rumbo.fail('insufficient_available',
      format('No hay suficiente dinero disponible para asignar: disponible %s.', rumbo.fmt_eur(v_available)),
      null, jsonb_build_object('available_cents', v_available, 'shortfall_cents', v_amount - v_available));
  end if;
  if v_kind = 'withdrawal' and v_available < v_amount then
    perform rumbo.fail('insufficient_available',
      format('Necesitas liberar antes dinero reservado: disponible %s.', rumbo.fmt_eur(v_available)),
      null, jsonb_build_object('available_cents', v_available, 'shortfall_cents', v_amount - v_available));
  end if;
  if v_kind in ('release', 'transfer') and v_reserved < v_amount then
    perform rumbo.fail('insufficient_reserve',
      format('En %s solo hay %s reservados.', rumbo.goal_label(v_goal_name), rumbo.fmt_eur(v_reserved)),
      null, jsonb_build_object('reserved_cents', v_reserved, 'shortfall_cents', v_amount - v_reserved,
                               'available_cents', v_available));
  end if;

  if v_kind = 'payment' and v_reserved < v_amount then
    v_shortfall := v_amount - v_reserved;
    if not v_cover then
      perform rumbo.fail('insufficient_reserve',
        format('Faltan %s reservados en %s para este pago.', rumbo.fmt_eur(v_shortfall), rumbo.goal_label(v_goal_name)),
        null, jsonb_build_object('shortfall_cents', v_shortfall, 'available_cents', v_available,
                                 'reserved_cents', v_reserved));
    end if;
    if v_available < v_shortfall then
      perform rumbo.fail('insufficient_available',
        format('Faltan %s reservados y solo hay %s disponibles para cubrirlos.',
               rumbo.fmt_eur(v_shortfall), rumbo.fmt_eur(v_available)),
        null, jsonb_build_object('shortfall_cents', v_shortfall, 'available_cents', v_available,
                                 'reserved_cents', v_reserved));
    end if;
    -- Asignación automática + pago, atómicos y agrupados.
    v_alloc_id := rumbo.insert_movement(p_space_id, 'allocate', v_shortfall, v_date, v_attr,
                                       'Asignación automática para cubrir un pago',
                                       v_goal, null, false, null, null, null);
    update rumbo.movements mv set group_id = 'g' || v_alloc_id where mv.id = v_alloc_id;
    v_created := v_created || v_alloc_id;
    v_created := v_created || rumbo.insert_movement(p_space_id, 'payment', v_amount, v_date, v_attr, v_note,
                                                   v_goal, null, false, 'g' || v_alloc_id, null, null);
  else
    v_created := v_created || rumbo.insert_movement(p_space_id, v_kind, v_amount, v_date, v_attr, v_note,
                                                   v_goal, v_to, v_initial, null, null, null);
  end if;

  v_state := rumbo.replay(p_space_id);  -- replay completo: valida o lanza ledger_conflict
  return jsonb_build_object('movements', rumbo.movements_json(p_space_id, v_created),
                            'savings', rumbo.savings_json(v_state));
end
$$;

create or replace function rumbo.a_void_movement(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r      jsonb := rumbo.parse_obj(p, '{"id": "id!", "reason": "text:0:300"}'::jsonb);
  v_id     bigint;
  v_mv     rumbo.movements%rowtype;
  v_ids    bigint[];
  v_state  jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select * into v_mv from rumbo.movements mv where mv.id = v_id and mv.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este movimiento no existe.');
  end if;
  if v_mv.status <> 'valid' then
    perform rumbo.fail('conflict',
      case when v_mv.status = 'voided' then 'Este movimiento ya está anulado.' else 'Este movimiento ya está corregido.' end,
      null, null, rumbo.movements_json(p_space_id, array[v_id]) -> 0);
  end if;
  if v_mv.group_id is not null then
    select array_agg(mv.id order by mv.id) into v_ids from rumbo.movements mv
     where mv.space_id = p_space_id and mv.group_id = v_mv.group_id and mv.status = 'valid';
  else
    v_ids := array[v_id];
  end if;
  update rumbo.movements mv set status = 'voided', voided_at = now(),
         void_reason = coalesce(v_r -> 'values' ->> 'reason', '')
   where mv.id = any (v_ids);
  v_state := rumbo.replay(p_space_id);
  return jsonb_build_object('movements', rumbo.movements_json(p_space_id, v_ids),
                            'savings', rumbo.savings_json(v_state));
end
$$;

create or replace function rumbo.a_correct_movement(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r      jsonb := rumbo.parse_obj(p, '{
               "id": "id!", "amount_cents": "amount!", "date": "date!",
               "attribution": "enum?:a|b|joint", "note": "text:0:300"}'::jsonb);
  v_vals   jsonb := v_r -> 'values';
  v_id     bigint;
  v_mv     rumbo.movements%rowtype;
  v_new    bigint;
  v_state  jsonb;
  v_list   jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_vals ->> 'id')::bigint;
  select * into v_mv from rumbo.movements mv where mv.id = v_id and mv.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este movimiento no existe.');
  end if;
  if v_mv.status <> 'valid' then
    perform rumbo.fail('conflict',
      case when v_mv.status = 'voided' then 'Este movimiento ya está anulado.' else 'Este movimiento ya está corregido.' end,
      null, null, rumbo.movements_json(p_space_id, array[v_id]) -> 0);
  end if;
  if v_mv.group_id is not null then
    perform rumbo.fail('grouped_movement',
      'Este movimiento forma parte de una operación combinada. Anúlalo y regístralo de nuevo.');
  end if;

  v_new := rumbo.insert_movement(
    p_space_id, v_mv.kind, (v_vals ->> 'amount_cents')::bigint, (v_vals ->> 'date')::date,
    case when v_vals ? 'attribution' then v_vals ->> 'attribution' else v_mv.attribution end,
    case when v_vals ? 'note' then v_vals ->> 'note' else v_mv.note end,
    v_mv.goal_id, v_mv.to_goal_id, v_mv.is_initial, null, v_mv.order_key, v_mv.id);
  update rumbo.movements mv set status = 'corrected', replaced_by_id = v_new where mv.id = v_id;

  v_state := rumbo.replay(p_space_id);  -- lanza ledger_conflict si deja algo imposible
  v_list := rumbo.movements_json(p_space_id, array[v_id, v_new]);
  return jsonb_build_object(
    'movement', (select e.val from jsonb_array_elements(v_list) as e(val) where (e.val ->> 'id')::bigint = v_new),
    'movements', v_list,
    'savings', rumbo.savings_json(v_state));
end
$$;

-- --- Contratos ---------------------------------------------------------------
-- Ciclo de vida: draft (se edita) → signing (una firma; texto congelado) →
-- signed (firmado por los dos; inmutable) → rescinded (rescisión firmada por
-- los dos; el texto y todas las firmas se conservan).

create or replace function rumbo.a_create_contract(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_p       jsonb := p;
  v_r       jsonb;
  v_vals    jsonb;
  v_errors  jsonb;
  v_cl      jsonb;
  v_name_a  text;
  v_name_b  text;
  v_fmt     smallint := 1;
  v_count   int;
  v_id      bigint;
begin
  -- Sin nombres (o null): se toman los del espacio en este momento.
  if jsonb_typeof(v_p -> 'party_a_name') = 'null' then
    v_p := v_p - 'party_a_name';
  end if;
  if jsonb_typeof(v_p -> 'party_b_name') = 'null' then
    v_p := v_p - 'party_b_name';
  end if;
  v_r := rumbo.parse_obj(v_p, '{
           "title": "text:1:120!", "template": "key?:1:30", "place": "text:0:120",
           "party_a_name": "text:1:80", "party_b_name": "text:1:80",
           "effective_date": "date?", "end_date": "date?", "intro": "text:0:6000"}'::jsonb);
  v_vals := v_r -> 'values';
  v_errors := v_r -> 'errors';
  v_cl := rumbo.parse_clauses(v_p -> 'clauses', 'clauses');
  v_errors := v_errors || (v_cl -> 'errors');
  if (v_vals ->> 'end_date')::date < (v_vals ->> 'effective_date')::date then
    v_errors := v_errors || jsonb_build_object('end_date',
                  'La fecha de fin no puede ser anterior a la de entrada en vigor.');
  end if;
  -- doc_format (opcional): versión de las fórmulas del documento con la que
  -- trabaja la app que lo crea (entero de 1 a 999; sin indicar o null → 1, la
  -- de las apps anteriores al campo). Después no se edita.
  if coalesce(jsonb_typeof(v_p -> 'doc_format'), 'null') <> 'null' then
    if jsonb_typeof(v_p -> 'doc_format') = 'number' and (v_p ->> 'doc_format') ~ '^[1-9][0-9]{0,2}$' then
      v_fmt := (v_p ->> 'doc_format')::smallint;
    else
      v_errors := v_errors || jsonb_build_object('doc_format', 'Valor no válido.');
    end if;
  end if;
  perform rumbo.require_valid(v_errors);

  -- Cuota (no es un error de un campo): los firmados no se pueden borrar, así
  -- que el mensaje solo propone borrar borradores si los hay.
  select count(*)::int into v_count from rumbo.contracts c where c.space_id = p_space_id;
  if v_count >= 200 then
    perform rumbo.fail('limit_reached',
      case when exists (select 1 from rumbo.contracts c where c.space_id = p_space_id and c.status = 'draft')
           then 'Habéis llegado al máximo de 200 contratos. Borrad algún borrador que ya no necesitéis para crear otro.'
           else 'Habéis llegado al máximo de 200 contratos. Los firmados se conservan como constancia y no se '
                || 'pueden borrar.' end,
      null, jsonb_build_object('max_contracts', 200));
  end if;

  select coalesce(v_vals ->> 'party_a_name', nullif(btrim(s.name_a), ''), 'Persona A'),
         coalesce(v_vals ->> 'party_b_name', nullif(btrim(s.name_b), ''), 'Persona B')
    into v_name_a, v_name_b
    from rumbo.spaces s where s.id = p_space_id;

  insert into rumbo.contracts (space_id, title, template, doc_format, place, party_a_name, party_b_name,
                               effective_date, end_date, intro, clauses)
  values (p_space_id, v_vals ->> 'title', coalesce(v_vals ->> 'template', 'custom'), v_fmt,
          coalesce(v_vals ->> 'place', ''), v_name_a, v_name_b,
          (v_vals ->> 'effective_date')::date, (v_vals ->> 'end_date')::date,
          coalesce(v_vals ->> 'intro', ''), v_cl -> 'items')
  returning id into v_id;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

create or replace function rumbo.a_update_contract(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id      bigint;
  v_status  text;
  v_cur     jsonb;
  v_eff     date;
  v_end     date;
  v_cl      jsonb;
  v_cas     jsonb;
  v_upd     jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select c.status,
         jsonb_build_object(
           'title', c.title, 'template', c.template, 'place', c.place,
           'party_a_name', c.party_a_name, 'party_b_name', c.party_b_name,
           'effective_date', to_char(c.effective_date, 'YYYY-MM-DD'),
           'end_date', to_char(c.end_date, 'YYYY-MM-DD'),
           'intro', c.intro, 'clauses', c.clauses),
         c.effective_date, c.end_date
    into v_status, v_cur, v_eff, v_end
    from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  if v_status <> 'draft' then
    perform rumbo.fail('contract_locked',
      case v_status
        when 'signing' then 'Este contrato ya tiene una firma y su texto no se puede cambiar. '
                            || 'Para editarlo, primero hay que retirar esa firma.'
        when 'signed' then 'Este contrato ya está firmado por los dos y no se puede modificar.'
        else 'Este contrato está rescindido y no se puede modificar.' end,
      null, jsonb_build_object('status', v_status), rumbo.contract_json(v_id));
  end if;
  -- Errores detallados por cláusula («clauses.2.body») antes del compare-and-set.
  if jsonb_typeof(p -> 'changes') = 'object' and (p -> 'changes') ? 'clauses' then
    v_cl := rumbo.parse_clauses(p -> 'changes' -> 'clauses', 'clauses');
    perform rumbo.require_valid(v_cl -> 'errors');
  end if;
  -- Las cláusulas se comparan como un todo.
  v_cas := rumbo.cas(p, v_cur, '{
      "title": "text:1:120", "template": "key:1:30", "place": "text:0:120",
      "party_a_name": "text:1:80", "party_b_name": "text:1:80",
      "effective_date": "date?", "end_date": "date?", "intro": "text:0:6000",
      "clauses": "clauses"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.contract_json(v_id));
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd ? 'effective_date' then
    v_eff := (v_upd ->> 'effective_date')::date;
  end if;
  if v_upd ? 'end_date' then
    v_end := (v_upd ->> 'end_date')::date;
  end if;
  if v_end < v_eff then
    perform rumbo.require_valid(jsonb_build_object('end_date',
      'La fecha de fin no puede ser anterior a la de entrada en vigor.'));
  end if;
  if v_upd <> '{}'::jsonb then
    update rumbo.contracts c set
      title = case when v_upd ? 'title' then v_upd ->> 'title' else c.title end,
      template = case when v_upd ? 'template' then v_upd ->> 'template' else c.template end,
      place = case when v_upd ? 'place' then v_upd ->> 'place' else c.place end,
      party_a_name = case when v_upd ? 'party_a_name' then v_upd ->> 'party_a_name' else c.party_a_name end,
      party_b_name = case when v_upd ? 'party_b_name' then v_upd ->> 'party_b_name' else c.party_b_name end,
      effective_date = case when v_upd ? 'effective_date' then (v_upd ->> 'effective_date')::date
                            else c.effective_date end,
      end_date = case when v_upd ? 'end_date' then (v_upd ->> 'end_date')::date else c.end_date end,
      intro = case when v_upd ? 'intro' then v_upd ->> 'intro' else c.intro end,
      clauses = case when v_upd ? 'clauses' then v_upd -> 'clauses' else c.clauses end,
      updated_at = now()
    where c.id = v_id;
  end if;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

create or replace function rumbo.a_delete_contract(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id      bigint;
  v_status  text;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select c.status into v_status from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  if v_status <> 'draft' or exists (select 1 from rumbo.contract_signatures s where s.contract_id = v_id) then
    perform rumbo.fail('contract_locked',
      case v_status
        when 'signing' then 'Este contrato ya tiene una firma. Para eliminarlo, primero hay que retirarla.'
        when 'signed' then 'Un contrato firmado no se puede eliminar: queda como constancia. '
                           || 'Si queréis dejarlo sin efecto, firmad los dos su rescisión.'
        when 'rescinded' then 'Un contrato rescindido se conserva como constancia y no se puede eliminar.'
        else 'Este contrato tiene firmas y no se puede eliminar.' end,
      null, jsonb_build_object('status', v_status), rumbo.contract_json(v_id));
  end if;
  delete from rumbo.contracts c where c.id = v_id;
  return jsonb_build_object('deleted_contract_id', v_id);
end
$$;

-- Firma el texto que la persona ha leído: content_hash debe coincidir con la
-- huella actual (si otro dispositivo cambió el borrador → conflict).
create or replace function rumbo.a_sign_contract(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{
                 "id": "id!", "signer": "enum:a|b!", "typed_name": "text:1:80!",
                 "content_hash": "text:1:200!"}'::jsonb);
  v_vals    jsonb := v_r -> 'values';
  v_errors  jsonb := v_r -> 'errors';
  v_svg     jsonb := rumbo.parse_signature(p -> 'signature_svg');
  v_id      bigint;
  v_signer  text;
  v_c       rumbo.contracts%rowtype;
  v_name    text;
  v_hash    text;
begin
  if v_svg ? 'e' then
    v_errors := v_errors || jsonb_build_object('signature_svg', v_svg -> 'e');
  end if;
  if v_vals ? 'content_hash' and (v_vals ->> 'content_hash') !~ '^[0-9a-f]{64}$' then
    v_errors := v_errors || jsonb_build_object('content_hash', 'Huella del contenido no válida.');
  end if;
  perform rumbo.require_valid(v_errors);
  v_id := (v_vals ->> 'id')::bigint;
  v_signer := v_vals ->> 'signer';
  select * into v_c from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  v_name := case when v_signer = 'a' then v_c.party_a_name else v_c.party_b_name end;
  if v_c.status in ('signed', 'rescinded') then
    perform rumbo.fail('contract_locked',
      case when v_c.status = 'signed' then 'Este contrato ya está firmado por los dos.'
           else 'Este contrato está rescindido y ya no se puede firmar.' end,
      null, jsonb_build_object('status', v_c.status), rumbo.contract_json(v_id));
  end if;
  if exists (select 1 from rumbo.contract_signatures s
              where s.contract_id = v_id and s.signer = v_signer and s.purpose = 'sign') then
    perform rumbo.fail('already_signed', format('%s ya ha firmado este contrato.', v_name), null,
                      jsonb_build_object('signer', v_signer, 'purpose', 'sign'), rumbo.contract_json(v_id));
  end if;
  v_hash := coalesce(v_c.content_hash,
                     rumbo.contract_hash(v_c.title, v_c.template, v_c.place, v_c.party_a_name, v_c.party_b_name,
                                         v_c.effective_date, v_c.end_date, v_c.intro, v_c.clauses, v_c.doc_format));
  if v_hash <> v_vals ->> 'content_hash' then
    perform rumbo.fail('conflict',
      'El texto del contrato ha cambiado desde que lo abriste. Léelo de nuevo antes de firmar.',
      jsonb_build_object('content_hash', 'El texto del contrato ha cambiado.'),
      jsonb_build_object('reason', 'content_changed', 'content_hash', v_hash),
      rumbo.contract_json(v_id));
  end if;
  if v_c.status = 'draft' then
    -- Primera firma: el texto queda congelado con su huella.
    update rumbo.contracts c set status = 'signing', content_hash = v_hash, updated_at = now() where c.id = v_id;
  end if;
  insert into rumbo.contract_signatures (contract_id, signer, purpose, typed_name, signature_svg, content_hash)
  values (v_id, v_signer, 'sign', v_vals ->> 'typed_name', v_svg ->> 'v', v_hash);
  if (select count(*) from rumbo.contract_signatures s where s.contract_id = v_id and s.purpose = 'sign') = 2 then
    update rumbo.contracts c set status = 'signed', signed_at = now(), updated_at = now() where c.id = v_id;
  elsif v_c.status <> 'draft' then
    update rumbo.contracts c set updated_at = now() where c.id = v_id;
  end if;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

-- Retira la firma de una persona mientras falta la otra. Sin firmas, el
-- contrato vuelve a borrador y se puede editar de nuevo.
create or replace function rumbo.a_withdraw_signature(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{"id": "id!", "signer": "enum:a|b!"}'::jsonb);
  v_id      bigint;
  v_signer  text;
  v_c       rumbo.contracts%rowtype;
  v_name    text;
  v_left    int;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_signer := v_r -> 'values' ->> 'signer';
  select * into v_c from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  v_name := case when v_signer = 'a' then v_c.party_a_name else v_c.party_b_name end;
  if v_c.status in ('signed', 'rescinded') then
    perform rumbo.fail('contract_locked',
      case when v_c.status = 'signed'
           then 'El contrato ya está firmado por los dos: las firmas no se pueden retirar. '
                || 'Si queréis dejarlo sin efecto, firmad los dos su rescisión.'
           else 'Este contrato está rescindido: sus firmas se conservan como constancia.' end,
      null, jsonb_build_object('status', v_c.status), rumbo.contract_json(v_id));
  end if;
  delete from rumbo.contract_signatures s where s.contract_id = v_id and s.signer = v_signer and s.purpose = 'sign';
  if not found then
    perform rumbo.fail('not_signed', format('%s no ha firmado este contrato.', v_name), null,
                      jsonb_build_object('signer', v_signer, 'purpose', 'sign'), rumbo.contract_json(v_id));
  end if;
  select count(*)::int into v_left from rumbo.contract_signatures s where s.contract_id = v_id and s.purpose = 'sign';
  update rumbo.contracts c set
    status = case when v_left = 0 then 'draft' else c.status end,
    content_hash = case when v_left = 0 then null else c.content_hash end,
    updated_at = now()
  where c.id = v_id;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

-- Firma de la rescisión de un contrato firmado. Con las dos firmas queda
-- rescindido; el texto y todas las firmas se conservan.
create or replace function rumbo.a_sign_rescission(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{"id": "id!", "signer": "enum:a|b!", "typed_name": "text:1:80!"}'::jsonb);
  v_vals    jsonb := v_r -> 'values';
  v_errors  jsonb := v_r -> 'errors';
  v_svg     jsonb := rumbo.parse_signature(p -> 'signature_svg');
  v_id      bigint;
  v_signer  text;
  v_c       rumbo.contracts%rowtype;
  v_name    text;
begin
  if v_svg ? 'e' then
    v_errors := v_errors || jsonb_build_object('signature_svg', v_svg -> 'e');
  end if;
  perform rumbo.require_valid(v_errors);
  v_id := (v_vals ->> 'id')::bigint;
  v_signer := v_vals ->> 'signer';
  select * into v_c from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  v_name := case when v_signer = 'a' then v_c.party_a_name else v_c.party_b_name end;
  if v_c.status = 'rescinded' then
    perform rumbo.fail('contract_locked', 'Este contrato ya está rescindido.', null,
                      jsonb_build_object('status', v_c.status), rumbo.contract_json(v_id));
  end if;
  if v_c.status <> 'signed' then
    perform rumbo.fail('contract_not_signed', 'Solo se puede rescindir un contrato que ya esté firmado por los dos.',
                      null, jsonb_build_object('status', v_c.status), rumbo.contract_json(v_id));
  end if;
  if exists (select 1 from rumbo.contract_signatures s
              where s.contract_id = v_id and s.signer = v_signer and s.purpose = 'rescind') then
    perform rumbo.fail('already_signed', format('%s ya ha firmado la rescisión de este contrato.', v_name), null,
                      jsonb_build_object('signer', v_signer, 'purpose', 'rescind'), rumbo.contract_json(v_id));
  end if;
  insert into rumbo.contract_signatures (contract_id, signer, purpose, typed_name, signature_svg, content_hash)
  values (v_id, v_signer, 'rescind', v_vals ->> 'typed_name', v_svg ->> 'v', v_c.content_hash);
  if (select count(*) from rumbo.contract_signatures s where s.contract_id = v_id and s.purpose = 'rescind') = 2 then
    update rumbo.contracts c set status = 'rescinded', rescinded_at = now(), updated_at = now() where c.id = v_id;
  else
    update rumbo.contracts c set updated_at = now() where c.id = v_id;
  end if;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

create or replace function rumbo.a_withdraw_rescission(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r       jsonb := rumbo.parse_obj(p, '{"id": "id!", "signer": "enum:a|b!"}'::jsonb);
  v_id      bigint;
  v_signer  text;
  v_c       rumbo.contracts%rowtype;
  v_name    text;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_signer := v_r -> 'values' ->> 'signer';
  select * into v_c from rumbo.contracts c where c.id = v_id and c.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este contrato ya no existe.');
  end if;
  v_name := case when v_signer = 'a' then v_c.party_a_name else v_c.party_b_name end;
  if v_c.status = 'rescinded' then
    perform rumbo.fail('contract_locked', 'La rescisión ya está firmada por los dos y no se puede retirar.', null,
                      jsonb_build_object('status', v_c.status), rumbo.contract_json(v_id));
  end if;
  delete from rumbo.contract_signatures s
   where s.contract_id = v_id and s.signer = v_signer and s.purpose = 'rescind';
  if not found then
    perform rumbo.fail('not_signed', format('%s no ha firmado la rescisión de este contrato.', v_name), null,
                      jsonb_build_object('signer', v_signer, 'purpose', 'rescind'), rumbo.contract_json(v_id));
  end if;
  update rumbo.contracts c set updated_at = now() where c.id = v_id;
  return jsonb_build_object('contract', rumbo.contract_json(v_id));
end
$$;

-- Defensa en profundidad: aunque algún código se saltara las acciones, el texto
-- de un contrato con firmas no puede cambiar, un contrato firmado o rescindido
-- no se puede borrar y sus firmas tampoco. La única excepción es el borrado en
-- cascada al eliminar el espacio completo (por ejemplo, la purga de
-- demostraciones caducadas): entonces la fila del espacio ya no existe.
create or replace function rumbo.tg_contracts_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' and exists (select 1 from rumbo.spaces s where s.id = old.space_id) then
      perform rumbo.fail('contract_locked', 'Un contrato con firmas no se puede eliminar.');
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or new.space_id is distinct from old.space_id
     or new.created_at is distinct from old.created_at then
    perform rumbo.fail('contract_locked', 'Estos datos del contrato no se pueden cambiar.');
  end if;
  -- Desde la primera firma el texto queda congelado.
  if old.status <> 'draft'
     and (new.title, new.template, new.place, new.party_a_name, new.party_b_name, new.effective_date,
          new.end_date, new.intro, new.clauses, new.doc_format)
         is distinct from
         (old.title, old.template, old.place, old.party_a_name, old.party_b_name, old.effective_date,
          old.end_date, old.intro, old.clauses, old.doc_format) then
    perform rumbo.fail('contract_locked', 'El texto de un contrato con firmas no se puede modificar.');
  end if;
  if new.status is distinct from old.status
     and not ((old.status = 'draft' and new.status = 'signing')
              or (old.status = 'signing' and new.status in ('draft', 'signed'))
              or (old.status = 'signed' and new.status = 'rescinded')) then
    perform rumbo.fail('contract_locked', 'Este cambio de estado del contrato no está permitido.');
  end if;
  if old.status in ('signed', 'rescinded')
     and (new.content_hash is distinct from old.content_hash or new.signed_at is distinct from old.signed_at) then
    perform rumbo.fail('contract_locked', 'Un contrato firmado no se puede modificar.');
  end if;
  if old.status = 'rescinded' and new.rescinded_at is distinct from old.rescinded_at then
    perform rumbo.fail('contract_locked', 'Un contrato rescindido no se puede modificar.');
  end if;
  if old.status = 'signing' and new.status = 'signing' and new.content_hash is distinct from old.content_hash then
    perform rumbo.fail('contract_locked', 'La huella de un contrato con firmas no se puede cambiar.');
  end if;
  -- Al congelarse, la huella guardada tiene que corresponder al contenido.
  if old.status = 'draft' and new.status = 'signing'
     and new.content_hash is distinct from rumbo.contract_hash(new.title, new.template, new.place,
           new.party_a_name, new.party_b_name, new.effective_date, new.end_date, new.intro, new.clauses,
           new.doc_format) then
    perform rumbo.fail('contract_locked', 'La huella no corresponde al contenido del contrato.');
  end if;
  if old.status = 'signing' and new.status = 'draft'
     and exists (select 1 from rumbo.contract_signatures s where s.contract_id = new.id) then
    perform rumbo.fail('contract_locked', 'El contrato aún tiene firmas.');
  end if;
  if new.status = 'signed' and old.status <> 'signed'
     and (select count(*) from rumbo.contract_signatures s
           where s.contract_id = new.id and s.purpose = 'sign' and s.content_hash = new.content_hash) <> 2 then
    perform rumbo.fail('contract_locked', 'Faltan firmas para dar el contrato por firmado.');
  end if;
  if new.status = 'rescinded' and old.status <> 'rescinded'
     and (select count(*) from rumbo.contract_signatures s
           where s.contract_id = new.id and s.purpose = 'rescind' and s.content_hash = new.content_hash) <> 2 then
    perform rumbo.fail('contract_locked', 'Faltan firmas para dar el contrato por rescindido.');
  end if;
  return new;
end
$$;

create or replace trigger contracts_guard
  before update or delete on rumbo.contracts
  for each row execute function rumbo.tg_contracts_guard();

create or replace function rumbo.tg_contract_signatures_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status  text;
  v_hash    text;
begin
  if tg_op = 'UPDATE' then
    perform rumbo.fail('contract_locked', 'Las firmas no se pueden modificar.');
  end if;
  if tg_op = 'INSERT' then
    -- Una firma solo se añade sobre el texto congelado y con su misma huella.
    select c.status, c.content_hash into v_status, v_hash from rumbo.contracts c where c.id = new.contract_id;
    if (new.purpose = 'sign' and v_status is distinct from 'signing')
       or (new.purpose = 'rescind' and v_status is distinct from 'signed')
       or new.content_hash is distinct from v_hash then
      perform rumbo.fail('contract_locked', 'Esta firma no corresponde al estado del contrato.');
    end if;
    return new;
  end if;
  -- DELETE. Si el contrato ya no existe es un borrado en cascada: se permite.
  select c.status into v_status from rumbo.contracts c where c.id = old.contract_id;
  if v_status = 'rescinded' or (v_status = 'signed' and old.purpose = 'sign') then
    perform rumbo.fail('contract_locked', 'Las firmas de un contrato firmado no se pueden borrar.');
  end if;
  return old;
end
$$;

create or replace trigger contract_signatures_guard
  before insert or update or delete on rumbo.contract_signatures
  for each row execute function rumbo.tg_contract_signatures_guard();

-- TRUNCATE no pasa por los disparadores de fila: se bloquea si hay contratos
-- con firmas.
create or replace function rumbo.tg_contracts_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from rumbo.contracts c where c.status <> 'draft') then
    perform rumbo.fail('contract_locked', 'Hay contratos con firmas: no se pueden borrar en bloque.');
  end if;
  return null;
end
$$;

create or replace trigger contracts_no_truncate
  before truncate on rumbo.contracts
  for each statement execute function rumbo.tg_contracts_no_truncate();

create or replace trigger contract_signatures_no_truncate
  before truncate on rumbo.contract_signatures
  for each statement execute function rumbo.tg_contracts_no_truncate();

-- --- Planes (calendario compartido) ------------------------------------------

-- Reglas que relacionan varios campos de un plan. Devuelve {campo: mensaje}.
create or replace function rumbo.event_errors(
  p_start_date date, p_end_date date, p_all_day boolean, p_start_time time, p_end_time time,
  p_repeat text, p_repeat_until date)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_errors  jsonb := '{}'::jsonb;
  v_repeat  text := coalesce(p_repeat, 'none');
begin
  if p_start_date is not null and p_end_date is not null then
    if p_end_date < p_start_date then
      v_errors := v_errors || jsonb_build_object('end_date', 'La fecha de fin no puede ser anterior a la de inicio.');
    elsif p_end_date - p_start_date >
          (case v_repeat when 'weekly' then 6 when 'monthly' then 27 when 'yearly' then 364 else 365 end) then
      v_errors := v_errors || jsonb_build_object('end_date', case v_repeat
        when 'weekly' then 'Un plan que se repite cada semana puede durar como máximo 7 días.'
        when 'monthly' then 'Un plan que se repite cada mes puede durar como máximo 28 días.'
        when 'yearly' then 'Un plan que se repite cada año puede durar como máximo 365 días.'
        else 'Un plan puede durar como máximo 366 días.' end);
    end if;
  end if;
  if coalesce(p_all_day, false) then
    if p_start_time is not null then
      v_errors := v_errors || jsonb_build_object('start_time', 'Un plan de todo el día no lleva hora.');
    end if;
    if p_end_time is not null then
      v_errors := v_errors || jsonb_build_object('end_time', 'Un plan de todo el día no lleva hora.');
    end if;
  elsif p_start_time is null then
    v_errors := v_errors || jsonb_build_object('start_time', 'Indica la hora de inicio o marca «Todo el día».');
  elsif p_end_time is not null and (p_end_date is null or p_end_date = p_start_date)
        and p_end_time <= p_start_time then
    v_errors := v_errors || jsonb_build_object('end_time',
                  'La hora de fin debe ser posterior a la de inicio (si termina otro día, indica la fecha de fin).');
  end if;
  if p_repeat_until is not null then
    if v_repeat = 'none' then
      v_errors := v_errors || jsonb_build_object('repeat_until', 'Solo se indica si el plan se repite.');
    elsif p_start_date is not null and p_repeat_until < p_start_date then
      v_errors := v_errors || jsonb_build_object('repeat_until',
                    'La repetición no puede terminar antes de la fecha del plan.');
    end if;
  end if;
  return v_errors;
end
$$;

create or replace function rumbo.a_create_event(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{
                  "title": "text:1:120!", "start_date": "date!", "end_date": "date?", "all_day": "bool",
                  "start_time": "time?", "end_time": "time?", "place": "text:0:200", "url": "url:2000",
                  "notes": "text:0:2000",
                  "category": "enum:plan|date|trip|family|friends|work|health|home|birthday|other",
                  "who": "enum:both|a|b", "repeat": "enum:none|weekly|monthly|yearly",
                  "repeat_until": "date?"}'::jsonb);
  v_vals     jsonb := v_r -> 'values';
  v_all_day  boolean := coalesce((v_vals ->> 'all_day')::boolean, false);
  v_repeat   text := coalesce(v_vals ->> 'repeat', 'none');
  v_errors   jsonb;
  v_count    int;
  v_id       bigint;
begin
  -- Los errores de formato de un campo prevalecen sobre las reglas combinadas.
  v_errors := rumbo.event_errors((v_vals ->> 'start_date')::date, (v_vals ->> 'end_date')::date, v_all_day,
                                 (v_vals ->> 'start_time')::time, (v_vals ->> 'end_time')::time,
                                 v_repeat, (v_vals ->> 'repeat_until')::date)
              || (v_r -> 'errors');
  perform rumbo.require_valid(v_errors);
  -- Cuota del espacio (no es un error de un campo). Los planes pasados se
  -- conservan (el calendario permite volver a meses anteriores), así que el
  -- máximo deja margen para muchos años de uso y sigue acotando lo que ocupa el
  -- estado que se descarga.
  select count(*)::int into v_count from rumbo.events e where e.space_id = p_space_id;
  if v_count >= 5000 then
    perform rumbo.fail('limit_reached',
      'Habéis llegado al máximo de 5000 planes. Borrad algunos antiguos para añadir más.',
      null, jsonb_build_object('max_events', 5000));
  end if;
  insert into rumbo.events (space_id, title, start_date, end_date, all_day, start_time, end_time,
                            place, url, notes, category, who, repeat, repeat_until)
  values (p_space_id, v_vals ->> 'title', (v_vals ->> 'start_date')::date, (v_vals ->> 'end_date')::date,
          v_all_day, (v_vals ->> 'start_time')::time, (v_vals ->> 'end_time')::time,
          coalesce(v_vals ->> 'place', ''), coalesce(v_vals ->> 'url', ''), coalesce(v_vals ->> 'notes', ''),
          coalesce(v_vals ->> 'category', 'plan'), coalesce(v_vals ->> 'who', 'both'),
          v_repeat, (v_vals ->> 'repeat_until')::date)
  returning id into v_id;
  return jsonb_build_object('event', rumbo.event_json(v_id));
end
$$;

create or replace function rumbo.a_update_event(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r    jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id   bigint;
  v_cur  jsonb;
  v_cas  jsonb;
  v_upd  jsonb;
  v_new  jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select rumbo.event_obj(e) into v_cur from rumbo.events e where e.id = v_id and e.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este plan ya no existe.');
  end if;
  v_cas := rumbo.cas(p, v_cur, '{
      "title": "text:1:120", "start_date": "date", "end_date": "date?", "all_day": "bool",
      "start_time": "time?", "end_time": "time?", "place": "text:0:200", "url": "url:2000",
      "notes": "text:0:2000",
      "category": "enum:plan|date|trip|family|friends|work|health|home|birthday|other",
      "who": "enum:both|a|b", "repeat": "enum:none|weekly|monthly|yearly", "repeat_until": "date?"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.event_json(v_id));
  end if;
  v_upd := v_cas -> 'updates';
  -- Las reglas combinadas se comprueban sobre el resultado final.
  v_new := v_cur || v_upd;
  perform rumbo.require_valid(rumbo.event_errors(
    (v_new ->> 'start_date')::date, (v_new ->> 'end_date')::date, (v_new ->> 'all_day')::boolean,
    (v_new ->> 'start_time')::time, (v_new ->> 'end_time')::time, v_new ->> 'repeat',
    (v_new ->> 'repeat_until')::date));
  if v_upd <> '{}'::jsonb then
    update rumbo.events e set
      title = case when v_upd ? 'title' then v_upd ->> 'title' else e.title end,
      start_date = case when v_upd ? 'start_date' then (v_upd ->> 'start_date')::date else e.start_date end,
      end_date = case when v_upd ? 'end_date' then (v_upd ->> 'end_date')::date else e.end_date end,
      all_day = case when v_upd ? 'all_day' then (v_upd ->> 'all_day')::boolean else e.all_day end,
      start_time = case when v_upd ? 'start_time' then (v_upd ->> 'start_time')::time else e.start_time end,
      end_time = case when v_upd ? 'end_time' then (v_upd ->> 'end_time')::time else e.end_time end,
      place = case when v_upd ? 'place' then v_upd ->> 'place' else e.place end,
      url = case when v_upd ? 'url' then v_upd ->> 'url' else e.url end,
      notes = case when v_upd ? 'notes' then v_upd ->> 'notes' else e.notes end,
      category = case when v_upd ? 'category' then v_upd ->> 'category' else e.category end,
      who = case when v_upd ? 'who' then v_upd ->> 'who' else e.who end,
      repeat = case when v_upd ? 'repeat' then v_upd ->> 'repeat' else e.repeat end,
      repeat_until = case when v_upd ? 'repeat_until' then (v_upd ->> 'repeat_until')::date else e.repeat_until end,
      updated_at = now()
    where e.id = v_id;
  end if;
  return jsonb_build_object('event', rumbo.event_json(v_id));
end
$$;

create or replace function rumbo.a_delete_event(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r   jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id  bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  delete from rumbo.events e where e.id = v_id and e.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este plan ya no existe.');
  end if;
  return jsonb_build_object('deleted_event_id', v_id);
end
$$;

-- --- Regalos -----------------------------------------------------------------

create or replace function rumbo.a_create_gift(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r      jsonb := rumbo.parse_obj(p, '{
                "owner": "enum:a|b!", "name": "text:1:120!",
                "category": "enum:clothing|shoes|accessories|jewelry|beauty|tech|books|home|experience|hobby|other",
                "brand": "text:0:80", "store": "text:0:80", "size": "text:0:40", "color": "text:0:60",
                "price_cents": "amount?", "url": "url:2000", "notes": "text:0:1000",
                "priority": "enum:high|medium|low"}'::jsonb);
  v_vals   jsonb := v_r -> 'values';
  v_count  int;
  v_id     bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  -- Cuota del espacio (no es un error de un campo).
  select count(*)::int into v_count from rumbo.gifts g where g.space_id = p_space_id;
  if v_count >= 1000 then
    perform rumbo.fail('limit_reached',
      'Habéis llegado al máximo de 1000 regalos. Borrad los que ya no necesitéis (por ejemplo, los ya recibidos) '
      || 'para añadir más.',
      null, jsonb_build_object('max_gifts', 1000));
  end if;
  insert into rumbo.gifts (space_id, owner, name, category, brand, store, size, color, price_cents, url,
                           notes, priority)
  values (p_space_id, v_vals ->> 'owner', v_vals ->> 'name', coalesce(v_vals ->> 'category', 'other'),
          coalesce(v_vals ->> 'brand', ''), coalesce(v_vals ->> 'store', ''), coalesce(v_vals ->> 'size', ''),
          coalesce(v_vals ->> 'color', ''), (v_vals ->> 'price_cents')::bigint, coalesce(v_vals ->> 'url', ''),
          coalesce(v_vals ->> 'notes', ''), coalesce(v_vals ->> 'priority', 'medium'))
  returning id into v_id;
  return jsonb_build_object('gift', rumbo.gift_json(v_id));
end
$$;

-- La lista (owner), el estado y la reserva no se editan aquí.
create or replace function rumbo.a_update_gift(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r    jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id   bigint;
  v_cur  jsonb;
  v_cas  jsonb;
  v_upd  jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  select rumbo.gift_obj(g) into v_cur from rumbo.gifts g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este regalo ya no existe.');
  end if;
  v_cas := rumbo.cas(p, v_cur, '{
      "name": "text:1:120",
      "category": "enum:clothing|shoes|accessories|jewelry|beauty|tech|books|home|experience|hobby|other",
      "brand": "text:0:80", "store": "text:0:80", "size": "text:0:40", "color": "text:0:60",
      "price_cents": "amount?", "url": "url:2000", "notes": "text:0:1000",
      "priority": "enum:high|medium|low"}'::jsonb);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, rumbo.gift_json(v_id));
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd <> '{}'::jsonb then
    update rumbo.gifts g set
      name = case when v_upd ? 'name' then v_upd ->> 'name' else g.name end,
      category = case when v_upd ? 'category' then v_upd ->> 'category' else g.category end,
      brand = case when v_upd ? 'brand' then v_upd ->> 'brand' else g.brand end,
      store = case when v_upd ? 'store' then v_upd ->> 'store' else g.store end,
      size = case when v_upd ? 'size' then v_upd ->> 'size' else g.size end,
      color = case when v_upd ? 'color' then v_upd ->> 'color' else g.color end,
      price_cents = case when v_upd ? 'price_cents' then (v_upd ->> 'price_cents')::bigint else g.price_cents end,
      url = case when v_upd ? 'url' then v_upd ->> 'url' else g.url end,
      notes = case when v_upd ? 'notes' then v_upd ->> 'notes' else g.notes end,
      priority = case when v_upd ? 'priority' then v_upd ->> 'priority' else g.priority end,
      updated_at = now()
    where g.id = v_id;
  end if;
  return jsonb_build_object('gift', rumbo.gift_json(v_id));
end
$$;

create or replace function rumbo.a_delete_gift(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r   jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id  bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  delete from rumbo.gifts g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este regalo ya no existe.');
  end if;
  return jsonb_build_object('deleted_gift_id', v_id);
end
$$;

-- «Lo regalo yo»: solo la otra persona (by distinto de owner) y mientras el
-- regalo no se haya recibido. Idempotente. No cambia updated_at, para no
-- delatar la sorpresa.
create or replace function rumbo.a_reserve_gift(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r     jsonb := rumbo.parse_obj(p, '{"id": "id!", "by": "enum:a|b!"}'::jsonb);
  v_id    bigint;
  v_by    text;
  v_g     rumbo.gifts%rowtype;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_by := v_r -> 'values' ->> 'by';
  select * into v_g from rumbo.gifts g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este regalo ya no existe.');
  end if;
  if v_by = v_g.owner then
    perform rumbo.require_valid(jsonb_build_object('by',
      'Un regalo de tu propia lista solo lo puede reservar la otra persona.'));
  end if;
  if v_g.status = 'received' then
    perform rumbo.fail('conflict', 'Este regalo ya está marcado como recibido.', null,
                      jsonb_build_object('reason', 'received'), rumbo.gift_json(v_id));
  end if;
  if v_g.reserved_by is distinct from v_by then
    update rumbo.gifts g set reserved_by = v_by, reserved_at = now() where g.id = v_id;
  end if;
  return jsonb_build_object('gift', rumbo.gift_json(v_id));
end
$$;

-- Quita la reserva (idempotente). Tampoco cambia updated_at.
create or replace function rumbo.a_unreserve_gift(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r    jsonb := rumbo.parse_obj(p, '{"id": "id!"}'::jsonb);
  v_id   bigint;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  perform 1 from rumbo.gifts g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este regalo ya no existe.');
  end if;
  update rumbo.gifts g set reserved_by = null, reserved_at = null where g.id = v_id and g.reserved_by is not null;
  return jsonb_build_object('gift', rumbo.gift_json(v_id));
end
$$;

-- Recibido / pendiente (idempotente). La reserva se conserva: en un regalo
-- recibido, reserved_by indica quién lo regaló.
create or replace function rumbo.a_set_gift_received(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r         jsonb := rumbo.parse_obj(p, '{"id": "id!", "received": "bool!"}'::jsonb);
  v_id        bigint;
  v_received  boolean;
  v_status    text;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_id := (v_r -> 'values' ->> 'id')::bigint;
  v_received := (v_r -> 'values' ->> 'received')::boolean;
  select g.status into v_status from rumbo.gifts g where g.id = v_id and g.space_id = p_space_id;
  if not found then
    perform rumbo.fail('not_found', 'Este regalo ya no existe.');
  end if;
  if v_received and v_status = 'wanted' then
    update rumbo.gifts g set status = 'received', received_at = now(), updated_at = now() where g.id = v_id;
  elsif not v_received and v_status = 'received' then
    update rumbo.gifts g set status = 'wanted', received_at = null, updated_at = now() where g.id = v_id;
  end if;
  return jsonb_build_object('gift', rumbo.gift_json(v_id));
end
$$;

-- Perfil de regalos (tallas y gustos) con compare-and-set por campo. Cada talla
-- es un campo independiente: changes/base llevan «sizes» como objeto parcial y
-- los conflictos se señalan como «sizes.shoes», «sizes.top»…
create or replace function rumbo.a_set_gift_profile(p_space_id bigint, p jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_r        jsonb := rumbo.parse_obj(p, '{"person": "enum:a|b!"}'::jsonb);
  v_person   text;
  v_changes  jsonb := p -> 'changes';
  v_base     jsonb := p -> 'base';
  v_keys     text[] := rumbo.gift_size_keys();
  v_prof     jsonb;
  v_cur      jsonb;
  v_specs    jsonb := '{"favorite_colors": "text:0:300", "favorite_brands": "text:0:300",
                        "likes": "text:0:1000", "dislikes": "text:0:1000"}'::jsonb;
  v_k        text;
  v_v        jsonb;
  v_cas      jsonb;
  v_upd      jsonb;
  v_sizes    jsonb;
begin
  perform rumbo.require_valid(v_r -> 'errors');
  v_person := v_r -> 'values' ->> 'person';
  if v_changes is null or jsonb_typeof(v_changes) <> 'object' then
    perform rumbo.require_valid(jsonb_build_object('changes', 'Faltan los cambios.'));
  end if;
  if v_changes ? 'sizes' then
    if jsonb_typeof(v_changes -> 'sizes') <> 'object' then
      perform rumbo.require_valid(jsonb_build_object('sizes', 'Formato no válido.'));
    end if;
    for v_k, v_v in select e.key, e.value from jsonb_each(v_changes -> 'sizes') as e loop
      v_changes := v_changes || jsonb_build_object('sizes.' || v_k, v_v);
    end loop;
    v_changes := v_changes - 'sizes';
  end if;
  if jsonb_typeof(v_base) = 'object' then
    if jsonb_typeof(v_base -> 'sizes') = 'object' then
      for v_k, v_v in select e.key, e.value from jsonb_each(v_base -> 'sizes') as e loop
        v_base := v_base || jsonb_build_object('sizes.' || v_k, v_v);
      end loop;
    end if;
    v_base := v_base - 'sizes';
  end if;

  v_prof := rumbo.gift_profile_json(p_space_id, v_person);
  v_cur := v_prof - 'sizes';
  foreach v_k in array v_keys loop
    v_cur := v_cur || jsonb_build_object('sizes.' || v_k, v_prof -> 'sizes' -> v_k);
    v_specs := v_specs || jsonb_build_object('sizes.' || v_k, 'text:0:40');
  end loop;

  v_cas := rumbo.cas(jsonb_build_object('changes', v_changes, 'base', v_base), v_cur, v_specs);
  if v_cas -> 'conflicts' <> '{}'::jsonb then
    perform rumbo.fail('conflict', rumbo.conflict_message(), v_cas -> 'conflicts', null, v_prof);
  end if;
  v_upd := v_cas -> 'updates';
  if v_upd <> '{}'::jsonb then
    v_sizes := v_prof -> 'sizes';
    foreach v_k in array v_keys loop
      if v_upd ? ('sizes.' || v_k) then
        v_sizes := v_sizes || jsonb_build_object(v_k, v_upd -> ('sizes.' || v_k));
      end if;
    end loop;
    insert into rumbo.gift_profiles (space_id, person, sizes, favorite_colors, favorite_brands, likes, dislikes,
                                     updated_at)
    values (p_space_id, v_person, v_sizes,
            coalesce(v_upd ->> 'favorite_colors', v_prof ->> 'favorite_colors'),
            coalesce(v_upd ->> 'favorite_brands', v_prof ->> 'favorite_brands'),
            coalesce(v_upd ->> 'likes', v_prof ->> 'likes'),
            coalesce(v_upd ->> 'dislikes', v_prof ->> 'dislikes'),
            now())
    on conflict (space_id, person) do update set
      sizes = excluded.sizes,
      favorite_colors = excluded.favorite_colors,
      favorite_brands = excluded.favorite_brands,
      likes = excluded.likes,
      dislikes = excluded.dislikes,
      updated_at = excluded.updated_at;
  end if;
  return jsonb_build_object('gift_profile', rumbo.gift_profile_json(p_space_id, v_person));
end
$$;

-- -----------------------------------------------------------------------------
-- Creación de espacios y datos de demostración
-- -----------------------------------------------------------------------------

create or replace function rumbo.create_default_tabs(p_space_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into rumbo.tabs (space_id, name, position)
  select p_space_id, d.name, (d.idx - 1)::int
    from unnest(array['Vivienda', 'Movilidad', 'Trámites y formación', 'Boda y celebraciones',
                      'Viajes y experiencias', 'Hogar', 'Seguridad económica', 'Otros'])
         with ordinality as d(name, idx);
end
$$;

-- Atajo para la demo: registra un movimiento con la acción real y devuelve
-- el id del último movimiento creado.
create or replace function rumbo.demo_mv(
  p_space_id bigint, p_kind text, p_amount bigint, p_date date, p_goal_id bigint,
  p_extra jsonb default '{}'::jsonb)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_res jsonb;
begin
  v_res := rumbo.a_add_movement(p_space_id,
    jsonb_build_object('kind', p_kind, 'amount_cents', p_amount, 'date', to_char(p_date, 'YYYY-MM-DD'))
    || case when p_goal_id is null then '{}'::jsonb else jsonb_build_object('goal_id', p_goal_id) end
    || p_extra);
  return (v_res -> 'movements' -> 0 ->> 'id')::bigint;
end
$$;

create or replace function rumbo.demo_goal(p_space_id bigint, p_tab_name text, p_goal jsonb)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_tab bigint;
begin
  select t.id into v_tab from rumbo.tabs t where t.space_id = p_space_id and t.name = p_tab_name;
  return (rumbo.a_create_goal(p_space_id, p_goal || jsonb_build_object('tab_id', v_tab)) -> 'goal' ->> 'id')::bigint;
end
$$;

-- Próximo día de la semana (ISO: 1 = lunes … 7 = domingo) estrictamente
-- posterior a p_from.
create or replace function rumbo.demo_next_dow(p_from date, p_dow int)
returns date
language sql
immutable
set search_path = ''
as $$
  select p_from + (((p_dow - extract(isodow from p_from)::int + 6) % 7) + 1)
$$;

-- Demo: planes de las próximas seis semanas.
create or replace function rumbo.seed_demo_plans(p_space_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_today  date := rumbo.today();
  v_tue    date := rumbo.demo_next_dow(rumbo.today(), 2);
  v_wed    date := rumbo.demo_next_dow(rumbo.today(), 3);
  v_thu    date := rumbo.demo_next_dow(rumbo.today(), 4);
  v_fri    date := rumbo.demo_next_dow(rumbo.today(), 5);
  v_sat    date := rumbo.demo_next_dow(rumbo.today(), 6);
  v_sun    date := rumbo.demo_next_dow(rumbo.today(), 7);
begin
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Cena en Casa Lola', 'category', 'date', 'who', 'both',
    'start_date', to_char(v_sat, 'YYYY-MM-DD'), 'start_time', '21:00', 'end_time', '23:00',
    'place', 'Calle de Cervantes 14, Madrid', 'url', 'https://www.example.com/casa-lola',
    'notes', 'Reserva a nombre de Lucía. Pedir mesa en la terraza.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Clase de salsa', 'category', 'plan', 'who', 'both',
    'start_date', to_char(v_tue, 'YYYY-MM-DD'), 'start_time', '20:00', 'end_time', '21:30',
    'place', 'Escuela de baile Compás, Calle de Toledo 41', 'repeat', 'weekly',
    'notes', 'Llevar calzado cómodo y una botella de agua.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Revisión en el dentista', 'category', 'health', 'who', 'a',
    'start_date', to_char(v_thu, 'YYYY-MM-DD'), 'start_time', '10:15', 'end_time', '11:00',
    'place', 'Clínica Dental Sonrisas, Calle de Alcalá 120'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Visita al piso de la calle del Olmo', 'category', 'home', 'who', 'both',
    'start_date', to_char(v_wed + 7, 'YYYY-MM-DD'), 'start_time', '18:30', 'end_time', '19:30',
    'place', 'Calle del Olmo 7, Madrid',
    'notes', 'Llevar la lista de preguntas para la agencia y medir el salón.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Comida en casa de los padres de Lucía', 'category', 'family', 'who', 'both',
    'start_date', to_char(v_sun + 7, 'YYYY-MM-DD'), 'start_time', '14:00',
    'place', 'Alcalá de Henares', 'notes', 'Llevamos el postre.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Escapada a Asturias', 'category', 'trip', 'who', 'both', 'all_day', true,
    'start_date', to_char(v_fri + 14, 'YYYY-MM-DD'), 'end_date', to_char(v_fri + 16, 'YYYY-MM-DD'),
    'place', 'Cangas de Onís (Asturias)',
    'notes', 'Casa rural reservada. Salimos el viernes después de comer.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Cumpleaños de Daniel', 'category', 'birthday', 'who', 'b', 'all_day', true,
    'start_date', to_char(v_today + 30, 'YYYY-MM-DD'), 'repeat', 'yearly',
    'notes', 'Comida con su familia el fin de semana siguiente.'));
  perform rumbo.a_create_event(p_space_id, jsonb_build_object(
    'title', 'Concierto con Marta y Javi', 'category', 'friends', 'who', 'both',
    'start_date', to_char(v_sat + 35, 'YYYY-MM-DD'), 'start_time', '21:30', 'end_time', '23:30',
    'place', 'Sala La Riviera, Madrid', 'url', 'https://www.example.com/entradas-concierto',
    'notes', 'Las entradas están en el correo de Daniel.'));
end
$$;

-- Demo: listas de regalos (una reserva y un regalo recibido en cada una) y
-- perfiles con tallas y gustos.
create or replace function rumbo.seed_demo_gifts(p_space_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_id  bigint;
begin
  -- Lista de Lucía (a): lo que le gustaría que le regalara Daniel.
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'a', 'name', 'Botines de ante', 'category', 'shoes', 'brand', 'Lumbre',
    'store', 'Zapatería Sol', 'size', '38', 'color', 'Marrón chocolate', 'price_cents', 8995,
    'url', 'https://www.example.com/botines-de-ante', 'priority', 'high',
    'notes', 'Con poco tacón, para ir a trabajar.'));
  v_id := (rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'a', 'name', 'Taller de cerámica para dos', 'category', 'experience',
    'store', 'Taller Barro Vivo', 'price_cents', 9000,
    'url', 'https://www.example.com/taller-de-ceramica', 'priority', 'high',
    'notes', 'Los sábados por la mañana. ¡Para hacerlo juntos!')) -> 'gift' ->> 'id')::bigint;
  perform rumbo.a_reserve_gift(p_space_id, jsonb_build_object('id', v_id, 'by', 'b'));
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'a', 'name', 'Jersey de punto grueso', 'category', 'clothing', 'brand', 'Norte',
    'size', 'S', 'color', 'Verde oliva', 'price_cents', 4995,
    'url', 'https://www.example.com/jersey-de-punto', 'priority', 'medium',
    'notes', 'Que no pique: mejor de lana merino.'));
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'a', 'name', 'Una novela de misterio', 'category', 'books', 'price_cents', 2290,
    'priority', 'low', 'notes', 'Cualquiera de la lista que tengo guardada en el móvil.'));
  v_id := (rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'a', 'name', 'Pendientes de plata pequeños', 'category', 'jewelry', 'color', 'Plata',
    'price_cents', 3500, 'priority', 'medium', 'notes', 'De aro, discretos.')) -> 'gift' ->> 'id')::bigint;
  perform rumbo.a_reserve_gift(p_space_id, jsonb_build_object('id', v_id, 'by', 'b'));
  perform rumbo.a_set_gift_received(p_space_id, jsonb_build_object('id', v_id, 'received', true));

  -- Lista de Daniel (b): lo que le gustaría que le regalara Lucía.
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'b', 'name', 'Zapatillas de running', 'category', 'shoes', 'brand', 'Zancada',
    'size', '43', 'color', 'Gris y naranja', 'price_cents', 11995,
    'url', 'https://www.example.com/zapatillas-running', 'priority', 'high',
    'notes', 'Para asfalto, con buena amortiguación.'));
  v_id := (rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'b', 'name', 'Auriculares inalámbricos con cancelación de ruido', 'category', 'tech',
    'color', 'Negro', 'price_cents', 17900, 'url', 'https://www.example.com/auriculares',
    'priority', 'medium')) -> 'gift' ->> 'id')::bigint;
  perform rumbo.a_reserve_gift(p_space_id, jsonb_build_object('id', v_id, 'by', 'a'));
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'b', 'name', 'Camisa de lino', 'category', 'clothing', 'store', 'Lino & Co.',
    'size', 'L', 'color', 'Azul claro', 'price_cents', 3995, 'priority', 'medium'));
  perform rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'b', 'name', 'Entradas para un concierto de jazz', 'category', 'experience', 'price_cents', 5000,
    'priority', 'low', 'notes', 'En el Café Central, cualquier fin de semana.'));
  v_id := (rumbo.a_create_gift(p_space_id, jsonb_build_object(
    'owner', 'b', 'name', 'Carretes para la cámara analógica', 'category', 'hobby', 'store', 'Foto Rápida',
    'price_cents', 1450, 'priority', 'low', 'notes', 'En color, ISO 400. Mejor un pack de tres.'))
    -> 'gift' ->> 'id')::bigint;
  perform rumbo.a_set_gift_received(p_space_id, jsonb_build_object('id', v_id, 'received', true));

  perform rumbo.a_set_gift_profile(p_space_id, jsonb_build_object('person', 'a', 'changes', jsonb_build_object(
    'sizes', jsonb_build_object('top', 'S', 'bottom', '38', 'jeans', '27', 'dress_suit', '38', 'shoes', '38',
                                'ring', '14', 'other', 'Guantes: S'),
    'favorite_colors', 'Verde oliva, burdeos y tonos tierra',
    'favorite_brands', 'Norte, Lumbre y cosmética natural',
    'likes', 'La cerámica, las novelas de misterio, las plantas y el café de especialidad.',
    'dislikes', 'Los perfumes muy intensos y la ropa con logotipos grandes.')));
  perform rumbo.a_set_gift_profile(p_space_id, jsonb_build_object('person', 'b', 'changes', jsonb_build_object(
    'sizes', jsonb_build_object('top', 'L', 'bottom', '44', 'jeans', '32', 'dress_suit', '52', 'shoes', '43',
                                'hat', 'M'),
    'favorite_colors', 'Azul marino, gris y verde botella',
    'favorite_brands', 'Zancada y Lino & Co.',
    'likes', 'Correr, el jazz, la fotografía analógica y cocinar los domingos.',
    'dislikes', 'Los aparatos que no sirven para nada y los calcetines con dibujos.')));
end
$$;

-- Demo: un contrato firmado por los dos y otro en borrador, con la versión 2
-- de las fórmulas del documento (DOC_FORMAT_LATEST en js/contracts-utils.js
-- cuando se escribieron estos textos).
create or replace function rumbo.seed_demo_contracts(p_space_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_today  date := rumbo.today();
  v_c      jsonb;
  v_id     bigint;
  -- Trazos de firma en una caja de 400 × 150.
  v_sig_a  text := 'M38 104 C46 78 54 50 60 34 C62 62 60 88 64 104 C74 100 86 96 98 98 '
                || 'M112 80 C110 94 118 104 126 94 C129 88 131 82 132 78 C131 92 135 102 144 98 '
                || 'M170 82 C158 78 152 98 162 102 C170 104 176 98 178 94 M192 80 L194 100 M196 66 L198 63 '
                || 'M232 84 C222 76 208 90 214 100 C220 108 232 98 236 88 L238 102 C252 96 268 92 286 92 '
                || 'M296 104 L304 70 L316 98 L328 70 L336 104 M346 102 L348 101';
  v_sig_b  text := 'M40 100 C40 72 42 50 44 34 C78 36 96 64 78 92 C70 102 54 104 42 100 '
                || 'M112 84 C102 78 94 96 104 100 C112 104 118 94 120 84 L122 102 '
                || 'M136 102 L138 82 C142 76 152 76 156 84 L158 102 M174 86 C176 80 180 78 184 80 M176 66 L177 63 '
                || 'M200 84 C190 80 186 98 196 102 C204 104 212 96 214 86 C210 82 202 84 200 90 '
                || 'M226 62 L226 102 C244 108 262 100 280 96 '
                || 'M292 104 L298 70 C318 66 324 84 304 88 L326 104 M338 102 L340 101';
begin
  v_c := rumbo.a_create_contract(p_space_id, jsonb_build_object(
    'title', 'Acuerdo de gastos compartidos', 'template', 'expenses', 'place', 'Madrid', 'doc_format', 2,
    'effective_date', to_char(date_trunc('month', v_today + interval '1 month'), 'YYYY-MM-DD'),
    'intro', 'I. Que ambas partes conviven en el mismo domicilio y comparten los gastos ordinarios del hogar.' || chr(10)
             || 'II. Que desean organizar esos gastos de forma justa, clara y transparente, para evitar malentendidos.',
    'clauses', jsonb_build_array(
      jsonb_build_object('title', 'Objeto', 'body',
        'Este acuerdo regula el reparto de los gastos comunes del hogar: alquiler, suministros (luz, agua, gas e '
        || 'internet), comunidad, compra de alimentación y productos de limpieza.'),
      jsonb_build_object('title', 'Aportaciones a la cuenta común', 'body',
        'Cada parte ingresará 650 € en la cuenta común durante los cinco primeros días de cada mes. Todos los gastos '
        || 'comunes se pagarán desde esa cuenta. Si un mes el saldo no fuera suficiente, cada parte aportará la mitad '
        || 'de la diferencia.'),
      jsonb_build_object('title', 'Gastos personales', 'body',
        'Los gastos personales de cada parte (ropa, ocio individual, transporte al trabajo y regalos a terceros) '
        || 'correrán a su cargo y no se pagarán con la cuenta común.'),
      jsonb_build_object('title', 'Gastos extraordinarios', 'body',
        'Cualquier gasto común no habitual de más de 200 € se consultará antes con la otra parte y solo se hará de '
        || 'mutuo acuerdo, salvo urgencia justificada.'),
      jsonb_build_object('title', 'Revisión del acuerdo', 'body',
        'Las partes revisarán este acuerdo cada seis meses o cuando cambie la situación económica de cualquiera de '
        || 'ellas. Cualquier cambio se recogerá en un nuevo acuerdo firmado por ambas.')))) -> 'contract';
  v_id := (v_c ->> 'id')::bigint;
  perform rumbo.a_sign_contract(p_space_id, jsonb_build_object(
    'id', v_id, 'signer', 'a', 'typed_name', 'Lucía Martín Gómez', 'signature_svg', v_sig_a,
    'content_hash', v_c ->> 'content_hash'));
  perform rumbo.a_sign_contract(p_space_id, jsonb_build_object(
    'id', v_id, 'signer', 'b', 'typed_name', 'Daniel Ruiz Ortega', 'signature_svg', v_sig_b,
    'content_hash', v_c ->> 'content_hash'));

  perform rumbo.a_create_contract(p_space_id, jsonb_build_object(
    'title', 'Reparto de tareas del hogar', 'template', 'chores', 'place', 'Madrid', 'doc_format', 2,
    'intro', 'Que ambas partes desean repartir las tareas del hogar de forma equilibrada.',
    'clauses', jsonb_build_array(
      jsonb_build_object('title', 'Cocina y platos', 'body',
        'La parte que cocine no fregará: esa tarea corresponderá a la otra. Los platos quedarán recogidos cada noche.'),
      jsonb_build_object('title', 'Limpieza semanal', 'body',
        'La limpieza general se hará los sábados por la mañana: Lucía se encargará de los baños y la cocina, y '
        || 'Daniel, de aspirar, fregar el suelo y cambiar las sábanas. Cada mes se intercambiarán los turnos.'),
      jsonb_build_object('title', 'La compra', 'body',
        'La compra principal se hará los domingos de forma conjunta, a partir de una lista compartida que cualquiera '
        || 'de las partes podrá completar.'))));
end
$$;

-- Datos ficticios coherentes, creados con las MISMAS acciones que usa la app
-- (cada movimiento pasa por la validación y el replay del libro).
create or replace function rumbo.seed_demo(p_space_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_today    date := rumbo.today();
  v_piso     bigint;
  v_fondo    bigint;
  v_japon    bigint;
  v_cocina   bigint;
  v_curso    bigint;
  v_coche    bigint;
  v_mv       bigint;
  v_task     bigint;
begin
  perform rumbo.a_set_names(p_space_id, '{"changes": {"name_a": "Lucía", "name_b": "Daniel"},
                                         "base": {"name_a": "", "name_b": ""}}'::jsonb);

  v_piso := rumbo.demo_goal(p_space_id, 'Vivienda', jsonb_build_object(
    'name', 'Entrada del piso', 'target_cents', 2400000, 'beneficiary', 'both', 'priority', 'high',
    'description', 'Entrada y gastos de compra de un piso de dos habitaciones',
    'desired_date', to_char(v_today + interval '24 months', 'YYYY-MM-DD'),
    'notes', 'Calculado con un 20 % de entrada más un 10 % de gastos.',
    'tasks', jsonb_build_array(
      jsonb_build_object('title', 'Comparar hipotecas en tres bancos'),
      jsonb_build_object('title', 'Pedir la nota simple del piso que nos gusta'),
      jsonb_build_object('title', 'Calcular gastos de notaría e impuestos'))));

  v_fondo := rumbo.demo_goal(p_space_id, 'Seguridad económica', jsonb_build_object(
    'name', 'Fondo de emergencia', 'target_cents', 900000, 'beneficiary', 'both', 'priority', 'high',
    'description', 'Seis meses de gastos fijos',
    'notes', 'No tocar salvo imprevistos de verdad.'));

  v_japon := rumbo.demo_goal(p_space_id, 'Viajes y experiencias', jsonb_build_object(
    'name', 'Viaje a Japón', 'beneficiary', 'both', 'priority', 'medium',
    'description', 'Dos semanas en primavera',
    'desired_date', to_char(v_today + interval '10 months', 'YYYY-MM-DD'),
    'budget_items', jsonb_build_array(
      jsonb_build_object('label', 'Vuelos', 'amount_cents', 180000),
      jsonb_build_object('label', 'Alojamiento', 'amount_cents', 210000),
      jsonb_build_object('label', 'Transporte interno', 'amount_cents', 60000),
      jsonb_build_object('label', 'Comidas y entradas', 'amount_cents', 100000)),
    'tasks', jsonb_build_array(
      jsonb_build_object('title', 'Renovar pasaportes'),
      jsonb_build_object('title', 'Reservar vuelos'),
      jsonb_build_object('title', 'Reservar alojamiento en Kioto'))));

  v_cocina := rumbo.demo_goal(p_space_id, 'Hogar', jsonb_build_object(
    'name', 'Reformar la cocina', 'target_cents', 800000, 'beneficiary', 'both', 'priority', 'medium',
    'desired_date', to_char(v_today - interval '1 month', 'YYYY-MM-DD'),
    'tasks', jsonb_build_array(
      jsonb_build_object('title', 'Pedir tres presupuestos'),
      jsonb_build_object('title', 'Elegir electrodomésticos'))));

  v_curso := rumbo.demo_goal(p_space_id, 'Trámites y formación', jsonb_build_object(
    'name', 'Curso de inglés', 'target_cents', 60000, 'beneficiary', 'b', 'priority', 'low',
    'description', 'Curso intensivo de nivel C1',
    'tasks', jsonb_build_array(
      jsonb_build_object('title', 'Elegir academia'),
      jsonb_build_object('title', 'Formalizar la matrícula'))));

  v_coche := rumbo.demo_goal(p_space_id, 'Movilidad', jsonb_build_object(
    'name', 'Coche eléctrico de segunda mano', 'target_cents', 1500000, 'beneficiary', 'both',
    'priority', 'low'));

  -- Movimientos en orden cronológico de registro.
  perform rumbo.demo_mv(p_space_id, 'deposit', 1200000, v_today - 150, null,
                       '{"is_initial": true, "attribution": "joint", "note": "Ahorros iniciales"}'::jsonb);
  perform rumbo.demo_mv(p_space_id, 'allocate', 400000, v_today - 150, v_fondo);
  perform rumbo.demo_mv(p_space_id, 'allocate', 500000, v_today - 140, v_piso);
  perform rumbo.demo_mv(p_space_id, 'deposit_to_goal', 50000, v_today - 120, v_japon,
                       '{"attribution": "a", "note": "Regalo de cumpleaños"}'::jsonb);
  perform rumbo.demo_mv(p_space_id, 'deposit', 150000, v_today - 90, null,
                       '{"attribution": "a", "note": "Ahorro del mes"}'::jsonb);
  v_mv := rumbo.demo_mv(p_space_id, 'deposit', 140000, v_today - 60, null,
                       '{"attribution": "b", "note": "Ahorro del mes"}'::jsonb);
  perform rumbo.a_correct_movement(p_space_id, jsonb_build_object(
    'id', v_mv, 'amount_cents', 150000, 'date', to_char(v_today - 60, 'YYYY-MM-DD'),
    'note', 'Ahorro del mes (importe corregido)'));
  perform rumbo.demo_mv(p_space_id, 'allocate', 50000, v_today - 60, v_coche);
  perform rumbo.demo_mv(p_space_id, 'allocate', 60000, v_today - 60, v_curso);
  perform rumbo.demo_mv(p_space_id, 'payment', 60000, v_today - 45, v_curso,
                       '{"note": "Matrícula del curso"}'::jsonb);
  perform rumbo.demo_mv(p_space_id, 'allocate', 150000, v_today - 30, v_japon);
  perform rumbo.demo_mv(p_space_id, 'allocate', 100000, v_today - 30, v_cocina);
  perform rumbo.demo_mv(p_space_id, 'withdrawal', 30000, v_today - 20, null,
                       '{"attribution": "joint", "note": "Reparación de la caldera"}'::jsonb);
  perform rumbo.demo_mv(p_space_id, 'transfer', 20000, v_today - 15, v_cocina,
                       jsonb_build_object('to_goal_id', v_japon, 'note', 'Priorizamos el viaje'));
  perform rumbo.demo_mv(p_space_id, 'deposit_to_goal', 80000, v_today - 7, v_piso,
                       '{"attribution": "b", "note": "Paga extra"}'::jsonb);
  perform rumbo.demo_mv(p_space_id, 'payment', 180000, v_today - 3, v_japon,
                       '{"attribution": "joint", "note": "Vuelos reservados"}'::jsonb);
  v_mv := rumbo.demo_mv(p_space_id, 'deposit', 25000, v_today - 2, null,
                       '{"attribution": "a", "note": "Ahorro del mes"}'::jsonb);
  perform rumbo.a_void_movement(p_space_id, jsonb_build_object('id', v_mv, 'reason', 'Registrado dos veces'));

  -- Progreso de tareas y estados.
  for v_task in
    select t.id from rumbo.tasks t
     where (t.goal_id = v_piso and t.position = 0)
        or (t.goal_id = v_japon and t.position in (0, 1))
        or (t.goal_id = v_cocina and t.position = 0)
        or t.goal_id = v_curso
  loop
    perform rumbo.a_update_task(p_space_id, jsonb_build_object(
      'id', v_task, 'changes', jsonb_build_object('done', true), 'base', jsonb_build_object('done', false)));
  end loop;
  select t.id into v_task from rumbo.tasks t where t.goal_id = v_cocina and t.position = 1;
  perform rumbo.a_update_task(p_space_id, jsonb_build_object(
    'id', v_task,
    'changes', jsonb_build_object('assignee', 'a', 'due_date', to_char(v_today + 20, 'YYYY-MM-DD')),
    'base', jsonb_build_object('assignee', null, 'due_date', null)));
  perform rumbo.a_create_task(p_space_id, jsonb_build_object(
    'goal_id', v_piso, 'title', 'Visitar pisos los sábados', 'assignee', 'both',
    'due_date', to_char(v_today + 14, 'YYYY-MM-DD')));

  perform rumbo.a_update_goal(p_space_id, '{"changes": {"status": "done"}, "base": {"status": "active"}}'::jsonb
                                         || jsonb_build_object('id', v_curso));
  perform rumbo.a_update_goal(p_space_id, '{"changes": {"status": "paused"}, "base": {"status": "active"}}'::jsonb
                                         || jsonb_build_object('id', v_coche));

  perform rumbo.seed_demo_plans(p_space_id);
  perform rumbo.seed_demo_gifts(p_space_id);
  perform rumbo.seed_demo_contracts(p_space_id);
end
$$;

-- -----------------------------------------------------------------------------
-- API pública (las únicas funciones accesibles con la clave pública)
-- -----------------------------------------------------------------------------

create or replace function public.rumbo_create_space(
  p_secret text, p_demo boolean default false, p_setup_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_demo      boolean := coalesce(p_demo, false);
  v_settings  rumbo.settings%rowtype;
  v_hash      text;
  v_count     int;
  v_id        bigint;
  v_old       bigint;
begin
  if not rumbo.valid_secret(p_secret) then
    perform rumbo.require_valid(jsonb_build_object('secret', 'El enlace generado no es válido.'));
  end if;
  v_hash := rumbo.secret_hash(p_secret);

  insert into rumbo.settings (id) values (1) on conflict (id) do nothing;
  -- Bloquea la configuración: serializa las creaciones y hace exacto el límite.
  select * into v_settings from rumbo.settings st where st.id = 1 for update;

  if v_demo then
    -- Purga por lotes de demos caducadas (acota el trabajo de cada llamada).
    for v_old in
      select s.id from rumbo.spaces s
       where s.is_demo and s.created_at < now() - interval '24 hours'
       order by s.created_at limit 5
    loop
      delete from rumbo.movements mv where mv.space_id = v_old;
      delete from rumbo.spaces s where s.id = v_old;
    end loop;
    select count(*)::int into v_count from rumbo.spaces s
     where s.is_demo and not rumbo.demo_expired(s.is_demo, s.created_at);
    if v_count >= 30 then
      perform rumbo.fail('limit_reached',
        'Ahora mismo hay demasiadas demostraciones abiertas. Inténtalo de nuevo más tarde.');
    end if;
  else
    if coalesce(v_settings.setup_code, '') <> '' then
      if coalesce(p_setup_code, '') = '' then
        perform rumbo.fail('setup_code_required', 'Hace falta el código de configuración para crear un espacio.',
                          jsonb_build_object('setup_code', 'Hace falta el código de configuración para crear un espacio.'));
      elsif p_setup_code <> v_settings.setup_code then
        perform rumbo.fail('setup_code_required', 'El código de configuración no es correcto.',
                          jsonb_build_object('setup_code', 'El código de configuración no es correcto.'));
      end if;
    end if;
    select count(*)::int into v_count from rumbo.spaces s where not s.is_demo;
    if v_count >= v_settings.max_real_spaces then
      perform rumbo.fail('limit_reached',
        format('Esta instalación ya tiene el máximo de espacios permitidos (%s). Para crear otro, '
               || 'aumenta max_real_spaces en la tabla rumbo.settings de Supabase.', v_settings.max_real_spaces),
        null, jsonb_build_object('max_real_spaces', v_settings.max_real_spaces));
    end if;
  end if;

  if exists (select 1 from rumbo.spaces s where s.token_hash = v_hash) then
    perform rumbo.require_valid(jsonb_build_object('secret', 'Este enlace ya está en uso. Genera otro.'));
  end if;

  insert into rumbo.spaces (token_hash, is_demo) values (v_hash, v_demo) returning id into v_id;
  perform rumbo.create_default_tabs(v_id);
  if v_demo then
    perform rumbo.seed_demo(v_id);
  end if;
  return jsonb_build_object('space', rumbo.space_json(v_id));
end
$$;

create or replace function public.rumbo_get_state(p_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return rumbo.state_json(rumbo.space_id_by_secret(p_secret));
end
$$;

create or replace function public.rumbo_get_rev(p_secret text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id   bigint := rumbo.space_id_by_secret(p_secret);
  v_rev  bigint;
begin
  select s.rev into v_rev from rumbo.spaces s where s.id = v_id;
  return v_rev;
end
$$;

-- Dispatcher único de escrituras.
create or replace function public.rumbo_mutate(p_secret text, p_op_id text, p_action text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_space_id   bigint;
  v_payload    jsonb := coalesce(p_payload, '{}'::jsonb);
  v_op_action  text;
  v_op_resp    jsonb;
  v_result     jsonb;
  v_rev        bigint;
  v_response   jsonb;
  v_is_demo    boolean;
  v_ops_day    int;
  v_ops_bytes  bigint;
  v_max_ops    int;
  v_max_bytes  bigint;
begin
  if not rumbo.valid_secret(p_secret) then
    perform rumbo.fail('unauthorized', 'Este enlace no es válido o ha sido regenerado.');
  end if;
  -- Bloquea el espacio: las escrituras concurrentes del mismo espacio se serializan.
  select s.id, s.is_demo into v_space_id, v_is_demo from rumbo.spaces s
   where s.token_hash = rumbo.secret_hash(p_secret) and not rumbo.demo_expired(s.is_demo, s.created_at)
     for update;
  if not found then
    perform rumbo.fail('unauthorized', 'Este enlace no es válido o ha sido regenerado.');
  end if;

  if p_op_id is null or char_length(p_op_id) < 8 or char_length(p_op_id) > 64 then
    perform rumbo.require_valid(jsonb_build_object('op_id', 'Identificador de operación no válido (8–64 caracteres).'));
  end if;
  if p_action is null or not (p_action = any (array[
       'set_names', 'create_tab', 'rename_tab', 'reorder_tabs', 'delete_tab',
       'create_goal', 'update_goal', 'set_budget', 'delete_goal',
       'create_task', 'update_task', 'delete_task', 'reorder_tasks',
       'add_movement', 'void_movement', 'correct_movement', 'regenerate_link',
       'create_contract', 'update_contract', 'delete_contract', 'sign_contract', 'withdraw_signature',
       'sign_rescission', 'withdraw_rescission',
       'create_event', 'update_event', 'delete_event',
       'create_gift', 'update_gift', 'delete_gift', 'reserve_gift', 'unreserve_gift', 'set_gift_received',
       'set_gift_profile'])) then
    perform rumbo.require_valid(jsonb_build_object('action', 'Acción desconocida.'));
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    perform rumbo.require_valid(jsonb_build_object('payload', 'Los datos de la operación deben ser un objeto JSON.'));
  end if;
  -- Tamaño máximo: 64 KB para los datos y otros 64 KB para «base» (los valores
  -- de partida de las ediciones con compare-and-set). base repite lo que se
  -- edita (en update_contract, la lista completa de cláusulas): si contara en
  -- el mismo límite, un borrador de más de 32 KB ya no se podría guardar.
  if pg_column_size(v_payload - 'base') > 65536 or pg_column_size(v_payload -> 'base') > 65536 then
    perform rumbo.require_valid(jsonb_build_object('payload',
      'Hay demasiado texto para guardarlo de una vez. Acorta el contenido y vuelve a intentarlo.'));
  end if;

  -- Idempotencia: un reintento con el mismo op_id devuelve la respuesta guardada.
  select o.action, o.response into v_op_action, v_op_resp
    from rumbo.ops o where o.space_id = v_space_id and o.op_id = p_op_id;
  if found then
    if v_op_action = p_action then
      return v_op_resp;
    end if;
    perform rumbo.fail('op_reused', 'Este identificador de operación ya se usó para otra acción.');
  end if;

  -- Cuotas por espacio (después de la idempotencia: un reintento siempre
  -- obtiene su respuesta). Acotan cuánto puede crecer rumbo.ops, que guarda la
  -- respuesta completa de cada operación durante 7 días.
  delete from rumbo.ops o where o.space_id = v_space_id and o.created_at < now() - interval '7 days';
  v_max_ops := case when v_is_demo then 500 else 3000 end;
  v_max_bytes := case when v_is_demo then 2097152 else 20971520 end;  -- 2 MB / 20 MB
  select count(*) filter (where o.created_at > now() - interval '24 hours')::int,
         coalesce(sum(pg_column_size(o.response)), 0)::bigint
    into v_ops_day, v_ops_bytes
    from rumbo.ops o where o.space_id = v_space_id;
  if v_ops_day >= v_max_ops or v_ops_bytes >= v_max_bytes then
    perform rumbo.fail('limit_reached',
      'Se han hecho demasiados cambios en poco tiempo en este espacio. Espera un rato y vuelve a intentarlo.',
      null, jsonb_build_object('max_ops_per_day', v_max_ops, 'max_ops_bytes', v_max_bytes));
  end if;

  -- Cada acción que toca dinero (add_movement, void_movement, correct_movement y
  -- update_goal con devolución de reserva) reproduce el libro completo antes de
  -- terminar; si algo queda imposible lanza ledger_conflict y se revierte todo.
  v_result := case p_action
    when 'set_names'        then rumbo.a_set_names(v_space_id, v_payload)
    when 'create_tab'       then rumbo.a_create_tab(v_space_id, v_payload)
    when 'rename_tab'       then rumbo.a_rename_tab(v_space_id, v_payload)
    when 'reorder_tabs'     then rumbo.a_reorder_tabs(v_space_id, v_payload)
    when 'delete_tab'       then rumbo.a_delete_tab(v_space_id, v_payload)
    when 'create_goal'      then rumbo.a_create_goal(v_space_id, v_payload)
    when 'update_goal'      then rumbo.a_update_goal(v_space_id, v_payload)
    when 'set_budget'       then rumbo.a_set_budget(v_space_id, v_payload)
    when 'delete_goal'      then rumbo.a_delete_goal(v_space_id, v_payload)
    when 'create_task'      then rumbo.a_create_task(v_space_id, v_payload)
    when 'update_task'      then rumbo.a_update_task(v_space_id, v_payload)
    when 'delete_task'      then rumbo.a_delete_task(v_space_id, v_payload)
    when 'reorder_tasks'    then rumbo.a_reorder_tasks(v_space_id, v_payload)
    when 'add_movement'     then rumbo.a_add_movement(v_space_id, v_payload)
    when 'void_movement'    then rumbo.a_void_movement(v_space_id, v_payload)
    when 'correct_movement' then rumbo.a_correct_movement(v_space_id, v_payload)
    when 'regenerate_link'  then rumbo.a_regenerate_link(v_space_id, v_payload)
    when 'create_contract'     then rumbo.a_create_contract(v_space_id, v_payload)
    when 'update_contract'     then rumbo.a_update_contract(v_space_id, v_payload)
    when 'delete_contract'     then rumbo.a_delete_contract(v_space_id, v_payload)
    when 'sign_contract'       then rumbo.a_sign_contract(v_space_id, v_payload)
    when 'withdraw_signature'  then rumbo.a_withdraw_signature(v_space_id, v_payload)
    when 'sign_rescission'     then rumbo.a_sign_rescission(v_space_id, v_payload)
    when 'withdraw_rescission' then rumbo.a_withdraw_rescission(v_space_id, v_payload)
    when 'create_event'        then rumbo.a_create_event(v_space_id, v_payload)
    when 'update_event'        then rumbo.a_update_event(v_space_id, v_payload)
    when 'delete_event'        then rumbo.a_delete_event(v_space_id, v_payload)
    when 'create_gift'         then rumbo.a_create_gift(v_space_id, v_payload)
    when 'update_gift'         then rumbo.a_update_gift(v_space_id, v_payload)
    when 'delete_gift'         then rumbo.a_delete_gift(v_space_id, v_payload)
    when 'reserve_gift'        then rumbo.a_reserve_gift(v_space_id, v_payload)
    when 'unreserve_gift'      then rumbo.a_unreserve_gift(v_space_id, v_payload)
    when 'set_gift_received'   then rumbo.a_set_gift_received(v_space_id, v_payload)
    when 'set_gift_profile'    then rumbo.a_set_gift_profile(v_space_id, v_payload)
  end;

  update rumbo.spaces s set rev = s.rev + 1 where s.id = v_space_id returning s.rev into v_rev;
  v_response := jsonb_build_object('result', v_result, 'rev', v_rev);

  -- Las claves de idempotencia solo sirven para reintentos cercanos (se purgan
  -- a los 7 días, antes de comprobar las cuotas).
  -- regenerate_link devuelve solo {ok:true}: el nuevo secreto nunca se guarda.
  insert into rumbo.ops (space_id, op_id, action, response) values (v_space_id, p_op_id, p_action, v_response);
  return v_response;
end
$$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------

revoke all on all tables in schema rumbo from public, anon, authenticated;
revoke all on all sequences in schema rumbo from public, anon, authenticated;
revoke all on all functions in schema rumbo from public, anon, authenticated;

revoke all on function public.rumbo_create_space(text, boolean, text) from public;
revoke all on function public.rumbo_get_state(text) from public;
revoke all on function public.rumbo_get_rev(text) from public;
revoke all on function public.rumbo_mutate(text, text, text, jsonb) from public;

grant execute on function public.rumbo_create_space(text, boolean, text) to anon, authenticated;
grant execute on function public.rumbo_get_state(text) to anon, authenticated;
grant execute on function public.rumbo_get_rev(text) to anon, authenticated;
grant execute on function public.rumbo_mutate(text, text, text, jsonb) to anon, authenticated;

comment on schema rumbo is 'Datos privados de «Rumbo». No se expone por la API: solo las funciones public.rumbo_*.';
comment on function public.rumbo_create_space(text, boolean, text) is 'Crea un espacio (real o demo) a partir de un secreto generado por el cliente.';
comment on function public.rumbo_get_state(text) is 'Estado completo del espacio del secreto.';
comment on function public.rumbo_get_rev(text) is 'Revisión actual del espacio (sondeo barato).';
comment on function public.rumbo_mutate(text, text, text, jsonb) is 'Única vía de escritura: acciones idempotentes por op_id.';
