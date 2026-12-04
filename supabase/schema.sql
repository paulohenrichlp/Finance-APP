-- Esquema do banco no Supabase para o app Finanças.
-- Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar de novo sem perder dados (usa IF NOT EXISTS / OR REPLACE).

-- ---------- Tabelas ----------
create table if not exists public.accounts (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'corrente' check (kind in ('corrente','poupanca','dinheiro','outra')),
  initial_balance bigint not null default 0,          -- centavos
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

create table if not exists public.categories (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('income','expense')),
  icon text,
  color text,
  parent_id uuid references public.categories(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

create table if not exists public.cards (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  credit_limit bigint not null default 0,              -- centavos
  closing_day int not null check (closing_day between 1 and 31),
  due_day int not null check (due_day between 1 and 31),
  account_id uuid references public.accounts(id),      -- conta que paga a fatura
  color text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

create table if not exists public.transactions (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null check (type in ('income','expense','transfer','card_payment')),
  amount bigint not null check (amount > 0),           -- centavos, sempre positivo
  date date not null,
  description text not null default '',
  notes text,
  account_id uuid references public.accounts(id),
  to_account_id uuid references public.accounts(id),
  card_id uuid references public.cards(id),
  invoice_month text check (invoice_month ~ '^\d{4}-\d{2}$'),
  category_id uuid references public.categories(id),
  paid boolean not null default true,
  installment_group uuid,
  installment_no int,
  installment_total int,
  recurrence_group uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

-- Cor do ícone da conta (v1.0.4)
alter table public.accounts add column if not exists color text;

-- Objetivos (v1.0.3)
create table if not exists public.goals (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  target_amount bigint not null check (target_amount > 0),   -- centavos
  deadline date,
  icon text,
  color text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

-- Movimentos do objetivo. transaction_id preenchido = passou por uma conta (despesa no aporte, receita na retirada).
create table if not exists public.goal_entries (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  goal_id uuid not null references public.goals(id),
  kind text not null check (kind in ('deposit','withdraw')),
  amount bigint not null check (amount > 0),                 -- centavos, sempre positivo
  date date not null,
  notes text,
  transaction_id uuid references public.transactions(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);

create index if not exists accounts_sync_idx on public.accounts (user_id, synced_at);
create index if not exists goals_sync_idx on public.goals (user_id, synced_at);
create index if not exists goal_entries_sync_idx on public.goal_entries (user_id, synced_at);
create index if not exists categories_sync_idx on public.categories (user_id, synced_at);
create index if not exists cards_sync_idx on public.cards (user_id, synced_at);
create index if not exists transactions_sync_idx on public.transactions (user_id, synced_at);
create index if not exists transactions_date_idx on public.transactions (user_id, date);

-- ---------- Sincronização: carimbo do servidor e "vale a alteração mais recente" ----------
create or replace function public.sync_stamp() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();                -- nunca confia no user_id vindo do app
  else
    new.user_id := old.user_id;
    if new.updated_at < old.updated_at then   -- alteração mais antiga que a do servidor: ignora
      return null;
    end if;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['accounts','categories','cards','transactions','goals','goal_entries'] loop
    execute format('drop trigger if exists %I_sync on public.%I', t, t);
    execute format('create trigger %I_sync before insert or update on public.%I for each row execute function public.sync_stamp()', t, t);
  end loop;
end $$;

-- ---------- Segurança por linha (RLS): cada usuário só vê os próprios dados ----------
do $$
declare t text;
begin
  foreach t in array array['accounts','categories','cards','transactions','goals','goal_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "dono" on public.%I', t);
    execute format('create policy "dono" on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('revoke all on public.%I from anon', t);
    -- Sem DELETE físico: a exclusão é lógica (deleted_at)
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('revoke delete on public.%I from authenticated', t);
  end loop;
end $$;
