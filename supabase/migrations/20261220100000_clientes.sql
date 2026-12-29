-- =====================================================================
-- CRM · Clientes (pessoa física e pessoa jurídica)
--
-- clientes: um cliente por linha (campos em data). tipo 'pf' ou 'pj'.
--   PF: nome, cpf, rg, estado civil, cônjuge, endereço, contato,
--       situação financeira. PJ: dados do cartão CNPJ, endereço, contato,
--       representante legal e situação financeira.
--   O servidor grava e protege: criadoPor/criadoNome/criadoTs,
--   documentos (certidões e arquivos: só pelas funções abaixo).
--   CPF/CNPJ: dígitos verificadores conferidos e sem repetição (o aviso diz
--   quem cadastrou e quando).
-- Quem vê: quem cadastrou, o corretor responsável e quem vê a equipe.
-- Documentos: armazenamento privado "clientes", em <id do cliente>/<arquivo>.
-- Permissão nova: 'clientes' (menu; todos os tipos de usuário por padrão).
-- Pode ser rodada mais de uma vez sem efeito colateral.
-- =====================================================================

create table if not exists public.clientes (
  id             text primary key,
  data           jsonb not null default '{}'::jsonb,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);
alter table public.clientes enable row level security;
create index if not exists clientes_doc_idx on public.clientes ((data ->> 'documento'));

-- ---------- Permissões: menu Clientes para todos ----------
create or replace function public.pode(p text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  me public.perfis;
  v  jsonb;
begin
  select * into me from public.perfis where id = auth.uid();
  if me.id is null or not me.ativo then return false; end if;
  if me.perfil = 'master' then return true; end if;
  v := me.permissoes -> p;
  if v is not null and jsonb_typeof(v) = 'boolean' then return (v #>> '{}')::boolean; end if;
  select c.data -> me.perfil -> p into v from public.config c where c.id = 'permissoes';
  if v is not null and jsonb_typeof(v) = 'boolean' then return (v #>> '{}')::boolean; end if;
  if me.perfil = 'diretor' then
    select c.data -> 'coordenador' -> p into v from public.config c where c.id = 'permissoes';
    if v is not null and jsonb_typeof(v) = 'boolean' then return (v #>> '{}')::boolean; end if;
  end if;
  if me.perfil in ('coordenador', 'diretor') then
    return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes','metas','equipe','conteudo','operacaoTodos','kanbanTodos','comunicacao');
  end if;
  return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes');
end $$;

-- ---------- CPF e CNPJ ----------
create or replace function public.cpf_valido(t text) returns boolean
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(t, ''), '\D', '', 'g'); s int; r int; i int;
begin
  if length(d) <> 11 or d ~ '^(\d)\1{10}$' then return false; end if;
  s := 0; for i in 1..9 loop s := s + substr(d, i, 1)::int * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> substr(d, 10, 1)::int then return false; end if;
  s := 0; for i in 1..10 loop s := s + substr(d, i, 1)::int * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = substr(d, 11, 1)::int;
end $$;

create or replace function public.cnpj_valido(t text) returns boolean
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(t, ''), '\D', '', 'g'); p1 int[] := '{5,4,3,2,9,8,7,6,5,4,3,2}'; p2 int[] := '{6,5,4,3,2,9,8,7,6,5,4,3,2}'; s int; r int; i int;
begin
  if length(d) <> 14 or d ~ '^(\d)\1{13}$' then return false; end if;
  s := 0; for i in 1..12 loop s := s + substr(d, i, 1)::int * p1[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> substr(d, 13, 1)::int then return false; end if;
  s := 0; for i in 1..13 loop s := s + substr(d, i, 1)::int * p2[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = substr(d, 14, 1)::int;
end $$;

-- Para a tela: CPF/CNPJ já cadastrado? (procura em TODOS os clientes; devolve só quem e quando)
create or replace function public.cliente_documento(p_doc text, p_ignorar_id text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d text := regexp_replace(coalesce(p_doc, ''), '\D', '', 'g'); r public.clientes;
begin
  if not public.ativo() then raise exception 'Acesso inativo.' using errcode = '42501'; end if;
  if d = '' then return null; end if;
  select * into r from public.clientes c where c.data ->> 'documento' = d and c.id is distinct from p_ignorar_id
   order by (c.data ->> 'criadoTs')::bigint nulls last limit 1;
  if r.id is null then return null; end if;
  return jsonb_build_object('nome', case when public.pode('equipe') or public.pode('operacaoTodos') or public.meu(r.data, 'corretorId') or public.meu(r.data, 'criadoPor')
                                         then coalesce(r.data ->> 'nome', r.data ->> 'razaoSocial') else null end,
    'criadoTs', r.data -> 'criadoTs',
    'corretorNome', coalesce((select nome from public.perfis where id::text = r.data ->> 'criadoPor'), r.data ->> 'criadoNome', ''));
end $$;
revoke all on function public.cliente_documento(text, text) from public, anon;
grant execute on function public.cliente_documento(text, text) to authenticated;

-- ---------- Validação e carimbo ----------
create or replace function public.clientes_guarda() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d     jsonb := coalesce(new.data, '{}'::jsonb);
  o     jsonb := case when tg_op = 'UPDATE' then old.data else null end;
  tipo  text  := coalesce(d ->> 'tipo', '');
  v_nome text;
  doc   text;
  cor   text  := btrim(coalesce(d ->> 'corretorId', ''));
  me    public.perfis; pr public.perfis; r public.clientes;
  quando text;
begin
  select * into me from public.perfis where id = auth.uid();
  if tipo not in ('pf', 'pj') then raise exception 'Informe se o cliente é pessoa física ou jurídica.' using errcode = '22023'; end if;
  v_nome := btrim(coalesce(d ->> case when tipo = 'pf' then 'nome' else 'razaoSocial' end, ''));
  if v_nome = '' then raise exception '%', case when tipo = 'pf' then 'Informe o nome completo do cliente.' else 'Informe a razão social.' end using errcode = '22023'; end if;
  if char_length(v_nome) > 200 then raise exception 'O nome pode ter até 200 caracteres.' using errcode = '22023'; end if;
  if btrim(coalesce(d ->> 'telefone', '')) = '' and btrim(coalesce(d ->> 'email', '')) = '' then
    raise exception 'Informe ao menos um telefone ou e-mail do cliente.' using errcode = '22023'; end if;
  if coalesce(d ->> 'email', '') <> '' and d ->> 'email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Confira o e-mail do cliente.' using errcode = '22023'; end if;

  -- CPF/CNPJ: guardado só com números, conferido e sem repetição
  doc := regexp_replace(coalesce(d ->> case when tipo = 'pf' then 'cpf' else 'cnpj' end, ''), '\D', '', 'g');
  if doc <> '' then
    if tipo = 'pf' and not public.cpf_valido(doc) then raise exception 'CPF inválido. Confira os números.' using errcode = '22023'; end if;
    if tipo = 'pj' and not public.cnpj_valido(doc) then raise exception 'CNPJ inválido. Confira os números.' using errcode = '22023'; end if;
    if tg_op = 'INSERT' or doc is distinct from coalesce(o ->> 'documento', '') then
      perform pg_advisory_xact_lock(hashtext('cliente-doc:' || doc));
      select * into r from public.clientes c where c.data ->> 'documento' = doc and c.id <> new.id limit 1;
      if r.id is not null then
        quando := case when r.data ? 'criadoTs' then to_char(to_timestamp((r.data ->> 'criadoTs')::bigint / 1000.0) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') else 'data não registrada' end;
        raise exception 'Este % já está cadastrado (em % por %).', case when tipo = 'pf' then 'CPF' else 'CNPJ' end, quando,
          coalesce((select nome from public.perfis where id::text = r.data ->> 'criadoPor'), r.data ->> 'criadoNome', 'outro usuário') using errcode = '23505';
      end if;
    end if;
  end if;
  if tipo = 'pf' and coalesce(d -> 'conjuge' ->> 'cpf', '') <> '' and not public.cpf_valido(d -> 'conjuge' ->> 'cpf') then
    raise exception 'CPF do cônjuge inválido.' using errcode = '22023'; end if;
  if tipo = 'pj' and coalesce(d -> 'representante' ->> 'cpf', '') <> '' and not public.cpf_valido(d -> 'representante' ->> 'cpf') then
    raise exception 'CPF do representante inválido.' using errcode = '22023'; end if;

  -- corretor responsável: só quem lança pela equipe escolhe; os demais ficam como responsáveis
  if not public.pode('operacaoTodos') then cor := case when tg_op = 'UPDATE' then coalesce(o ->> 'corretorId', auth.uid()::text) else auth.uid()::text end; end if;
  if cor = '' then cor := coalesce(o ->> 'corretorId', auth.uid()::text, ''); end if;
  if cor <> '' then
    if cor !~ '^[0-9a-fA-F-]{36}$' then raise exception 'Corretor responsável inválido.' using errcode = '22023'; end if;
    select * into pr from public.perfis where id = cor::uuid;
    if pr.id is null then raise exception 'Corretor responsável não encontrado.' using errcode = '22023'; end if;
  end if;

  d := d || jsonb_build_object('tipo', tipo, 'documento', doc, 'corretorId', cor, 'corretorNome', coalesce(pr.nome, ''),
                               case when tipo = 'pf' then 'nome' else 'razaoSocial' end, v_nome);
  if tg_op = 'INSERT' then
    d := d || jsonb_build_object('criadoPor', coalesce(auth.uid()::text, d ->> 'criadoPor', ''), 'criadoNome', coalesce(me.nome, d ->> 'criadoNome', ''),
                                 'criadoTs', (extract(epoch from now()) * 1000)::bigint, 'documentos', '[]'::jsonb);
  else
    d := d || jsonb_build_object('criadoPor', o -> 'criadoPor', 'criadoNome', o -> 'criadoNome', 'criadoTs', o -> 'criadoTs');
    -- certidões e documentos só mudam pelas funções cliente_documento_registrar / cliente_documento_remover
    if coalesce(current_setting('clientes.documentos', true), '') <> '1' then
      d := d || jsonb_build_object('documentos', coalesce(o -> 'documentos', '[]'::jsonb));
    end if;
  end if;
  new.data := d;
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists clientes_guarda on public.clientes;
create trigger clientes_guarda before insert or update on public.clientes
  for each row execute function public.clientes_guarda();

-- ---------- Regras de acesso ----------
create or replace function public.cliente_ve(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.clientes c where c.id = p_id and public.ativo()
    and (public.pode('equipe') or public.pode('operacaoTodos') or public.meu(c.data, 'corretorId') or public.meu(c.data, 'criadoPor')));
$$;
create or replace function public.cliente_edita(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.clientes c where c.id = p_id and public.pode('clientes')
    and (public.pode('operacaoTodos') or public.meu(c.data, 'corretorId') or public.meu(c.data, 'criadoPor')));
$$;
grant execute on function public.cliente_ve(text), public.cliente_edita(text) to authenticated;

drop policy if exists clientes_ler on public.clientes;
drop policy if exists clientes_criar on public.clientes;
drop policy if exists clientes_editar on public.clientes;
drop policy if exists clientes_apagar on public.clientes;
create policy clientes_ler on public.clientes for select to authenticated
  using (public.ativo() and (public.pode('equipe') or public.pode('operacaoTodos') or public.meu(data, 'corretorId') or public.meu(data, 'criadoPor')));
create policy clientes_criar on public.clientes for insert to authenticated
  with check (public.pode('clientes'));
create policy clientes_editar on public.clientes for update to authenticated
  using (public.pode('clientes') and (public.pode('operacaoTodos') or public.meu(data, 'corretorId') or public.meu(data, 'criadoPor')))
  with check (public.pode('clientes'));
create policy clientes_apagar on public.clientes for delete to authenticated
  using (public.pode('operacaoTodos') or (public.pode('clientes') and public.meu(data, 'criadoPor')));
revoke all on public.clientes from anon;
grant select, insert, update, delete on public.clientes to authenticated;

-- ---------- Certidões e documentos (armazenamento privado) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clientes', 'clientes', false, 20971520, array[
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', 'text/plain',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists clientes_docs_ler on storage.objects;
drop policy if exists clientes_docs_enviar on storage.objects;
drop policy if exists clientes_docs_apagar on storage.objects;
create policy clientes_docs_ler on storage.objects for select to authenticated
  using (bucket_id = 'clientes' and public.cliente_ve((storage.foldername(name))[1]));
create policy clientes_docs_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'clientes' and public.cliente_edita((storage.foldername(name))[1]));
create policy clientes_docs_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'clientes' and (owner = auth.uid() or public.cliente_edita((storage.foldername(name))[1])));

create or replace function public.cliente_documento_registrar(p_id text, p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.clientes; me public.perfis; a jsonb;
  caminho text := coalesce(p_doc ->> 'path', '');
  nome text := btrim(coalesce(p_doc ->> 'nome', ''));
begin
  if not public.cliente_edita(p_id) then raise exception 'Cliente não encontrado ou sem permissão.' using errcode = '42501'; end if;
  select * into c from public.clientes where id = p_id for update;
  if caminho not like p_id || '/%' or caminho like '%..%' then raise exception 'Arquivo inválido.' using errcode = '22023'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'clientes' and name = caminho) then
    raise exception 'O arquivo não chegou ao servidor. Tente anexar de novo.' using errcode = '22023'; end if;
  if jsonb_array_length(case when jsonb_typeof(c.data -> 'documentos') = 'array' then c.data -> 'documentos' else '[]'::jsonb end) >= 50 then
    raise exception 'Um cliente pode ter até 50 documentos.' using errcode = '22023'; end if;
  if nome = '' then nome := regexp_replace(caminho, '^.*/', ''); end if;
  select * into me from public.perfis where id = auth.uid();
  a := jsonb_build_object('id', gen_random_uuid()::text, 'nome', left(nome, 160), 'path', caminho,
    'categoria', left(coalesce(nullif(btrim(p_doc ->> 'categoria'), ''), 'Outro'), 80),
    'tipo', left(coalesce(p_doc ->> 'tipo', ''), 120), 'tamanho', coalesce((p_doc ->> 'tamanho')::bigint, 0),
    'porId', auth.uid()::text, 'porNome', me.nome, 'ts', (extract(epoch from now()) * 1000)::bigint);
  perform set_config('clientes.documentos', '1', true);
  update public.clientes set data = jsonb_set(data, '{documentos}', (case when jsonb_typeof(data -> 'documentos') = 'array' then data -> 'documentos' else '[]'::jsonb end) || a)
   where id = p_id;
  perform set_config('clientes.documentos', '', true);
  return a;
end $$;

create or replace function public.cliente_documento_remover(p_id text, p_doc text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.clientes; a jsonb;
begin
  if not public.cliente_edita(p_id) then raise exception 'Cliente não encontrado ou sem permissão.' using errcode = '42501'; end if;
  select * into c from public.clientes where id = p_id for update;
  select x into a from jsonb_array_elements(case when jsonb_typeof(c.data -> 'documentos') = 'array' then c.data -> 'documentos' else '[]'::jsonb end) x where x ->> 'id' = p_doc;
  if a is null then return null; end if;
  perform set_config('clientes.documentos', '1', true);
  update public.clientes set data = jsonb_set(data, '{documentos}',
    coalesce((select jsonb_agg(x) from jsonb_array_elements(data -> 'documentos') x where x ->> 'id' <> p_doc), '[]'::jsonb))
   where id = p_id;
  perform set_config('clientes.documentos', '', true);
  return a; -- a tela apaga o arquivo do armazenamento com o "path" devolvido
end $$;
revoke all on function public.cliente_documento_registrar(text, jsonb), public.cliente_documento_remover(text, text) from public, anon;
grant execute on function public.cliente_documento_registrar(text, jsonb), public.cliente_documento_remover(text, text) to authenticated;

-- ---------- Tempo real ----------
do $$
begin
  execute 'alter publication supabase_realtime add table public.clientes';
exception when duplicate_object then null;
end $$;
