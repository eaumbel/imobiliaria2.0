-- =====================================================================
-- CRM · Imóveis (cadastro compatível com anúncio de portal, ex.: Chaves na Mão)
--
-- imoveis: o ANÚNCIO (o que pode ser publicado). Um imóvel por linha (campos em data):
--   finalidade (venda | aluguel | venda_aluguel | lancamento), tipo, status,
--   endereço (CEP, rua, número, bairro, cidade, UF) e como mostrar no anúncio,
--   valores (venda/aluguel, condomínio ou "isento", IPTU), áreas, cômodos,
--   o que inclui no imóvel e no condomínio, diferenciais, título e descrição
--   (com SEO), fotos (até 15, só pelas funções abaixo).
--   O servidor gera o código (ex.: AP0001), confere os obrigatórios e barra
--   número de andar ou de apartamento no título e na descrição.
-- imoveis_interno: o que NUNCA vai para o anúncio, em tabela separada para a
--   página externa jamais ter acesso: proprietários (clientes; um cliente pode
--   ter vários imóveis), unidade/andar/bloco/complemento, representação com ou
--   sem exclusividade, chaves, comissão, valor mínimo, matrícula etc.
-- Quem vê: o anúncio, todos com o menu Imóveis (o estoque é da imobiliária);
--   as informações internas, só o corretor responsável, quem cadastrou e quem
--   vê a equipe / lança por todos.
-- Fotos: armazenamento público "imoveis" (feito para ser publicado), em
--   <id do imóvel>/<arquivo>; enviar e apagar só quem edita o imóvel.
-- Permissão nova: 'imoveis' (menu; todos os tipos de usuário por padrão).
-- Pode ser rodada mais de uma vez sem efeito colateral.
-- =====================================================================

create table if not exists public.imoveis (
  id             text primary key,
  data           jsonb not null default '{}'::jsonb,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);
alter table public.imoveis enable row level security;
create unique index if not exists imoveis_codigo_idx on public.imoveis (upper(data ->> 'codigo'));
create sequence if not exists public.imoveis_codigo_seq;

create table if not exists public.imoveis_interno (
  id             text primary key references public.imoveis (id) on delete cascade,
  data           jsonb not null default '{}'::jsonb,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);
alter table public.imoveis_interno enable row level security;

-- ---------- Permissões: menu Imóveis para todos ----------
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
    return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes','imoveis','metas','equipe','conteudo','operacaoTodos','kanbanTodos','comunicacao');
  end if;
  return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes','imoveis');
end $$;

-- ---------- Número de andar ou de apartamento no texto do anúncio ----------
-- (a tela faz a mesma conferência, com aviso detalhado, antes de salvar)
create or replace function public.imovel_texto_unidade(t text) returns boolean
language sql immutable as $$
  select coalesce(t, '') ~* '\m(apto|apt|ap|apartamento|unidade|unid)\.?[[:space:]:-]*(n[º°o]\.?[[:space:]]*)?[0-9]+(?![0-9]|[[:space:]]*(quartos?|dormit|dorms?|su[ií]tes?|banheiros?|vagas?|m2|m²|metros|andares|pavimentos))'
      or coalesce(t, '') ~* '[0-9]+[[:space:]]*(º|°|ª|o)?[[:space:]]*andar(?!es)'
      or coalesce(t, '') ~* '\mandar[[:space:]:-]*(n[º°o]\.?[[:space:]]*)?[0-9]'
      or coalesce(t, '') ~* '\m(primeiro|segundo|terceiro|quarto|quinto|sexto|s[eé]timo|oitavo|nono|d[eé]cimo|vig[eé]simo|trig[eé]simo)[[:space:]]+andar(?!es)';
$$;

create or replace function public.imoveis_guarda() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d    jsonb := coalesce(new.data, '{}'::jsonb);
  o    jsonb := case when tg_op = 'UPDATE' then old.data else null end;
  fin  text  := coalesce(d ->> 'finalidade', '');
  tipo text  := btrim(coalesce(d ->> 'tipo', ''));
  e    jsonb := coalesce(d -> 'endereco', '{}'::jsonb);
  cod  text  := upper(btrim(coalesce(d ->> 'codigo', '')));
  cor  text  := btrim(coalesce(d ->> 'corretorId', ''));
  me   public.perfis; pr public.perfis;
  num  numeric;
  pre  text;
begin
  select * into me from public.perfis where id = auth.uid();
  if fin not in ('venda', 'aluguel', 'venda_aluguel', 'lancamento') then
    raise exception 'Informe se o imóvel é para venda, aluguel, venda e aluguel ou lançamento.' using errcode = '22023'; end if;
  if tipo = '' then raise exception 'Informe o tipo do imóvel.' using errcode = '22023'; end if;
  -- endereço obrigatório
  if length(regexp_replace(coalesce(e ->> 'cep', ''), '\D', '', 'g')) <> 8 then raise exception 'Informe o CEP do imóvel (8 números).' using errcode = '22023'; end if;
  if btrim(coalesce(e ->> 'logradouro', '')) = '' then raise exception 'Informe a rua do imóvel.' using errcode = '22023'; end if;
  if btrim(coalesce(e ->> 'numero', '')) = '' then raise exception 'Informe o número do endereço (ou S/N).' using errcode = '22023'; end if;
  if btrim(coalesce(e ->> 'bairro', '')) = '' then raise exception 'Informe o bairro do imóvel.' using errcode = '22023'; end if;
  if btrim(coalesce(e ->> 'cidade', '')) = '' then raise exception 'Informe a cidade do imóvel.' using errcode = '22023'; end if;
  if coalesce(e ->> 'uf', '') !~ '^[A-Z]{2}$' then raise exception 'Informe a UF do imóvel.' using errcode = '22023'; end if;
  -- valores obrigatórios conforme a finalidade
  if fin in ('venda', 'venda_aluguel', 'lancamento') and not coalesce((jsonb_typeof(d -> 'valorVenda') = 'number' and (d ->> 'valorVenda')::numeric > 0), false) then
    raise exception '%', case when fin = 'lancamento' then 'Informe o valor (a partir de) do lançamento.' else 'Informe o valor de venda.' end using errcode = '22023'; end if;
  if fin in ('aluguel', 'venda_aluguel') and not coalesce((jsonb_typeof(d -> 'valorAluguel') = 'number' and (d ->> 'valorAluguel')::numeric > 0), false) then
    raise exception 'Informe o valor do aluguel.' using errcode = '22023'; end if;
  if coalesce((d ->> 'condominioIsento')::boolean, false) then
    d := d || jsonb_build_object('condominio', 0);
  elsif not coalesce((jsonb_typeof(d -> 'condominio') = 'number' and (d ->> 'condominio')::numeric > 0), false) then
    raise exception 'Informe o valor do condomínio (ou marque que não tem condomínio).' using errcode = '22023';
  end if;
  foreach pre in array array['valorVenda', 'valorAluguel', 'iptu', 'areaUtil', 'areaTotal'] loop
    if d ? pre and jsonb_typeof(d -> pre) <> 'null' then
      if jsonb_typeof(d -> pre) <> 'number' or (d ->> pre)::numeric < 0 then raise exception 'Valor inválido em %.', pre using errcode = '22023'; end if;
    end if;
  end loop;
  -- anúncio
  if btrim(coalesce(d ->> 'titulo', '')) = '' then raise exception 'Informe o título do anúncio.' using errcode = '22023'; end if;
  if char_length(d ->> 'titulo') > 120 then raise exception 'O título pode ter até 120 caracteres.' using errcode = '22023'; end if;
  if char_length(coalesce(d ->> 'descricao', '')) > 6000 then raise exception 'A descrição pode ter até 6000 caracteres.' using errcode = '22023'; end if;
  if public.imovel_texto_unidade(d ->> 'titulo') or public.imovel_texto_unidade(d ->> 'descricao') then
    raise exception 'O título e a descrição não podem informar o número do andar nem do apartamento. Use os campos internos.' using errcode = '22023'; end if;

  -- código do imóvel: gerado pelo servidor quando vazio (prefixo pelo tipo), sem repetição
  if cod = '' then cod := coalesce(o ->> 'codigo', ''); end if;
  if cod = '' then
    pre := case lower(tipo) when 'apartamento' then 'AP' when 'cobertura' then 'CO' when 'casa' then 'CA' when 'casa de condomínio' then 'CC' when 'sobrado' then 'SO'
      when 'kitnet / studio' then 'KI' when 'flat' then 'FL' when 'loft' then 'LO' when 'terreno' then 'TE' when 'lote em condomínio' then 'LT'
      when 'chácara' then 'CH' when 'sítio' then 'SI' when 'fazenda' then 'FA' when 'sala comercial' then 'SA' when 'loja' then 'LJ'
      when 'galpão / depósito' then 'GA' when 'prédio comercial' then 'PR' when 'ponto comercial' then 'PC' when 'garagem' then 'GR' else 'IM' end;
    cod := pre || lpad(nextval('public.imoveis_codigo_seq')::text, 4, '0');
  end if;
  if cod !~ '^[A-Z0-9-]{2,20}$' then raise exception 'Código do imóvel inválido: use letras, números e hífen.' using errcode = '22023'; end if;
  if exists (select 1 from public.imoveis i where upper(i.data ->> 'codigo') = cod and i.id <> new.id) then
    raise exception 'Já existe um imóvel com o código %.', cod using errcode = '23505'; end if;

  -- corretor responsável: só quem lança pela equipe escolhe
  if not public.pode('operacaoTodos') then cor := case when tg_op = 'UPDATE' then coalesce(o ->> 'corretorId', auth.uid()::text) else auth.uid()::text end; end if;
  if cor = '' then cor := coalesce(o ->> 'corretorId', auth.uid()::text, ''); end if;
  if cor <> '' then
    if cor !~ '^[0-9a-fA-F-]{36}$' then raise exception 'Corretor responsável inválido.' using errcode = '22023'; end if;
    select * into pr from public.perfis where id = cor::uuid;
    if pr.id is null then raise exception 'Corretor responsável não encontrado.' using errcode = '22023'; end if;
  end if;
  if coalesce(d ->> 'status', '') not in ('disponivel', 'reservado', 'vendido', 'alugado', 'suspenso') then d := d || '{"status": "disponivel"}'; end if;

  d := d || jsonb_build_object('codigo', cod, 'finalidade', fin, 'tipo', tipo, 'corretorId', cor, 'corretorNome', coalesce(pr.nome, ''));
  if tg_op = 'INSERT' then
    d := d || jsonb_build_object('criadoPor', coalesce(auth.uid()::text, ''), 'criadoNome', coalesce(me.nome, ''),
                                 'criadoTs', (extract(epoch from now()) * 1000)::bigint, 'fotos', '[]'::jsonb);
  else
    d := d || jsonb_build_object('criadoPor', o -> 'criadoPor', 'criadoNome', o -> 'criadoNome', 'criadoTs', o -> 'criadoTs');
    -- fotos só mudam pelas funções imovel_foto_registrar / imovel_foto_remover / imovel_fotos_ordenar
    if coalesce(current_setting('imoveis.fotos', true), '') <> '1' then
      d := d || jsonb_build_object('fotos', coalesce(o -> 'fotos', '[]'::jsonb));
    end if;
  end if;
  new.data := d;
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists imoveis_guarda on public.imoveis;
create trigger imoveis_guarda before insert or update on public.imoveis
  for each row execute function public.imoveis_guarda();

-- ---------- Regras de acesso ----------
create or replace function public.imovel_edita(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.imoveis i where i.id = p_id and public.pode('imoveis')
    and (public.pode('operacaoTodos') or public.meu(i.data, 'corretorId') or public.meu(i.data, 'criadoPor')));
$$;
create or replace function public.imovel_ve_interno(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.imoveis i where i.id = p_id and public.ativo()
    and (public.pode('equipe') or public.pode('operacaoTodos') or public.meu(i.data, 'corretorId') or public.meu(i.data, 'criadoPor')));
$$;
grant execute on function public.imovel_edita(text), public.imovel_ve_interno(text), public.imovel_texto_unidade(text) to authenticated;

drop policy if exists imoveis_ler on public.imoveis;
drop policy if exists imoveis_criar on public.imoveis;
drop policy if exists imoveis_editar on public.imoveis;
drop policy if exists imoveis_apagar on public.imoveis;
create policy imoveis_ler on public.imoveis for select to authenticated
  using (public.ativo() and (public.pode('imoveis') or public.pode('equipe')));
create policy imoveis_criar on public.imoveis for insert to authenticated
  with check (public.pode('imoveis'));
create policy imoveis_editar on public.imoveis for update to authenticated
  using (public.pode('imoveis') and (public.pode('operacaoTodos') or public.meu(data, 'corretorId') or public.meu(data, 'criadoPor')))
  with check (public.pode('imoveis'));
create policy imoveis_apagar on public.imoveis for delete to authenticated
  using (public.pode('operacaoTodos') or (public.pode('imoveis') and public.meu(data, 'criadoPor')));
revoke all on public.imoveis from anon;
grant select, insert, update, delete on public.imoveis to authenticated;
grant usage on sequence public.imoveis_codigo_seq to authenticated;

-- ---------- Informações internas ----------
create or replace function public.imoveis_interno_guarda() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d   jsonb := coalesce(new.data, '{}'::jsonb);
  o   jsonb := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;
  ps  jsonb := coalesce(d -> 'proprietarios', '[]'::jsonb);
  x   text;
  exc text := coalesce(d ->> 'exclusividade', '');
begin
  if jsonb_typeof(ps) <> 'array' then raise exception 'Proprietários inválidos.' using errcode = '22023'; end if;
  if jsonb_array_length(ps) > 10 then raise exception 'Um imóvel pode ter até 10 proprietários.' using errcode = '22023'; end if;
  for x in select jsonb_array_elements_text(ps) loop
    if not exists (select 1 from public.clientes c where c.id = x) then raise exception 'Proprietário não encontrado no cadastro de clientes.' using errcode = '22023'; end if;
    -- só vincula um cliente novo quem enxerga esse cliente
    if not (coalesce(o -> 'proprietarios', '[]'::jsonb) ? x) and not public.cliente_ve(x) then
      raise exception 'Você não tem acesso a um dos clientes informados como proprietário.' using errcode = '42501'; end if;
  end loop;
  if exc not in ('sim', 'nao') then raise exception 'Informe a representação: com ou sem exclusividade.' using errcode = '22023'; end if;
  if exc = 'sim' and not coalesce((jsonb_typeof(d -> 'exclusividadeDias') = 'number' and (d ->> 'exclusividadeDias')::numeric between 1 and 3650), false) then
    raise exception 'Informe o prazo da exclusividade em dias (de 1 a 3650).' using errcode = '22023'; end if;
  if exc = 'nao' then d := d - 'exclusividadeDias' - 'exclusividadeInicio'; end if;
  new.data := d || jsonb_build_object('proprietarios', ps);
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists imoveis_interno_guarda on public.imoveis_interno;
create trigger imoveis_interno_guarda before insert or update on public.imoveis_interno
  for each row execute function public.imoveis_interno_guarda();

drop policy if exists imoveis_interno_ler on public.imoveis_interno;
drop policy if exists imoveis_interno_criar on public.imoveis_interno;
drop policy if exists imoveis_interno_editar on public.imoveis_interno;
drop policy if exists imoveis_interno_apagar on public.imoveis_interno;
create policy imoveis_interno_ler on public.imoveis_interno for select to authenticated using (public.imovel_ve_interno(id));
create policy imoveis_interno_criar on public.imoveis_interno for insert to authenticated with check (public.imovel_edita(id));
create policy imoveis_interno_editar on public.imoveis_interno for update to authenticated using (public.imovel_edita(id)) with check (public.imovel_edita(id));
create policy imoveis_interno_apagar on public.imoveis_interno for delete to authenticated using (public.imovel_edita(id));
revoke all on public.imoveis_interno from anon;
grant select, insert, update, delete on public.imoveis_interno to authenticated;

-- ---------- Fotos (armazenamento público, até 15 por imóvel) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imoveis', 'imoveis', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists imoveis_fotos_enviar on storage.objects;
drop policy if exists imoveis_fotos_apagar on storage.objects;
create policy imoveis_fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'imoveis' and public.imovel_edita((storage.foldername(name))[1]));
create policy imoveis_fotos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'imoveis' and (owner = auth.uid() or public.imovel_edita((storage.foldername(name))[1])));

create or replace function public.imovel_foto_registrar(p_id text, p_foto jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  i public.imoveis; f jsonb;
  caminho text := coalesce(p_foto ->> 'path', '');
begin
  if not public.imovel_edita(p_id) then raise exception 'Imóvel não encontrado ou sem permissão.' using errcode = '42501'; end if;
  select * into i from public.imoveis where id = p_id for update;
  if caminho not like p_id || '/%' or caminho like '%..%' then raise exception 'Arquivo inválido.' using errcode = '22023'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'imoveis' and name = caminho) then
    raise exception 'A foto não chegou ao servidor. Tente enviar de novo.' using errcode = '22023'; end if;
  if jsonb_array_length(case when jsonb_typeof(i.data -> 'fotos') = 'array' then i.data -> 'fotos' else '[]'::jsonb end) >= 15 then
    raise exception 'Cada imóvel pode ter até 15 fotos.' using errcode = '22023'; end if;
  f := jsonb_build_object('id', gen_random_uuid()::text, 'path', caminho, 'nome', left(coalesce(p_foto ->> 'nome', ''), 160),
    'largura', coalesce((p_foto ->> 'largura')::int, 0), 'altura', coalesce((p_foto ->> 'altura')::int, 0),
    'tamanho', coalesce((p_foto ->> 'tamanho')::bigint, 0), 'porId', auth.uid()::text, 'ts', (extract(epoch from now()) * 1000)::bigint);
  perform set_config('imoveis.fotos', '1', true);
  update public.imoveis set data = jsonb_set(data, '{fotos}', (case when jsonb_typeof(data -> 'fotos') = 'array' then data -> 'fotos' else '[]'::jsonb end) || f) where id = p_id;
  perform set_config('imoveis.fotos', '', true);
  return f;
end $$;

create or replace function public.imovel_foto_remover(p_id text, p_foto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.imoveis; f jsonb;
begin
  if not public.imovel_edita(p_id) then raise exception 'Imóvel não encontrado ou sem permissão.' using errcode = '42501'; end if;
  select * into i from public.imoveis where id = p_id for update;
  select x into f from jsonb_array_elements(case when jsonb_typeof(i.data -> 'fotos') = 'array' then i.data -> 'fotos' else '[]'::jsonb end) x where x ->> 'id' = p_foto;
  if f is null then return null; end if;
  perform set_config('imoveis.fotos', '1', true);
  update public.imoveis set data = jsonb_set(data, '{fotos}',
    coalesce((select jsonb_agg(x) from jsonb_array_elements(data -> 'fotos') x where x ->> 'id' <> p_foto), '[]'::jsonb)) where id = p_id;
  perform set_config('imoveis.fotos', '', true);
  return f; -- a tela apaga o arquivo do armazenamento com o "path" devolvido
end $$;

-- nova ordem das fotos (a primeira é a capa do anúncio): tem de ser exatamente as mesmas fotos
create or replace function public.imovel_fotos_ordenar(p_id text, p_ordem jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.imoveis; atual jsonb; nova jsonb;
begin
  if not public.imovel_edita(p_id) then raise exception 'Imóvel não encontrado ou sem permissão.' using errcode = '42501'; end if;
  select * into i from public.imoveis where id = p_id for update;
  atual := case when jsonb_typeof(i.data -> 'fotos') = 'array' then i.data -> 'fotos' else '[]'::jsonb end;
  if jsonb_typeof(p_ordem) <> 'array' or jsonb_array_length(p_ordem) <> jsonb_array_length(atual)
     or (select count(distinct v) from jsonb_array_elements_text(p_ordem) v) <> jsonb_array_length(atual)
     or exists (select 1 from jsonb_array_elements_text(p_ordem) v where not exists (select 1 from jsonb_array_elements(atual) x where x ->> 'id' = v)) then
    raise exception 'A lista de fotos mudou. Recarregue e tente de novo.' using errcode = '22023'; end if;
  select jsonb_agg(x order by o.n) into nova from jsonb_array_elements_text(p_ordem) with ordinality o(v, n)
    join jsonb_array_elements(atual) x on x ->> 'id' = o.v;
  perform set_config('imoveis.fotos', '1', true);
  update public.imoveis set data = jsonb_set(data, '{fotos}', coalesce(nova, '[]'::jsonb)) where id = p_id;
  perform set_config('imoveis.fotos', '', true);
  return coalesce(nova, '[]'::jsonb);
end $$;
revoke all on function public.imovel_foto_registrar(text, jsonb), public.imovel_foto_remover(text, text), public.imovel_fotos_ordenar(text, jsonb) from public, anon;
grant execute on function public.imovel_foto_registrar(text, jsonb), public.imovel_foto_remover(text, text), public.imovel_fotos_ordenar(text, jsonb) to authenticated;

-- ---------- Tempo real ----------
do $$
begin
  execute 'alter publication supabase_realtime add table public.imoveis';
exception when duplicate_object then null;
end $$;
do $$
begin
  execute 'alter publication supabase_realtime add table public.imoveis_interno';
exception when duplicate_object then null;
end $$;
