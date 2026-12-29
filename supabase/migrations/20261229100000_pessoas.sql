-- =====================================================================
-- Gestão de Pessoas (DRD · 17 pilares): avaliação, PDI, 1:1 e feedback
--
-- pessoas_avaliacoes: a avaliação e a AUTOAVALIAÇÃO do corretor (notas 1 a 4
--   por pilar). Só o próprio corretor preenche; ao enviar, trava. A gestão
--   pode reabrir.
-- pessoas_notas: as NOTAS DO GESTOR (mesmo id da avaliação), em tabela
--   separada porque o corretor só pode ler depois da liberação. A liberação é
--   feita por pessoas_liberar(), que exige uma reunião 1:1 registrada na data
--   da avaliação ou depois dela.
-- pessoas_pdi: plano com até 3 pilares. Ligado a uma avaliação, só aparece
--   para o corretor depois que as notas dela forem liberadas.
-- pessoas_reunioes / pessoas_feedbacks: o corretor lê os próprios.
-- Quem gere: permissão 'pessoasGestao' (Master, Diretor e Coordenador por
--   padrão). Ninguém gere a si mesmo: quem é da gestão e também é avaliado vê
--   o próprio desenvolvimento como qualquer corretor.
-- Permissões novas: 'pessoas' (menu, todos) e 'pessoasGestao'.
-- Pode ser rodada mais de uma vez sem efeito colateral.
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array['pessoas_avaliacoes', 'pessoas_notas', 'pessoas_pdi', 'pessoas_reunioes', 'pessoas_feedbacks'] loop
    execute format('create table if not exists public.%I (
      id             text primary key,
      data           jsonb not null default ''{}''::jsonb,
      atualizado_em  timestamptz not null default now(),
      atualizado_por uuid default auth.uid())', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create index if not exists %I on public.%I ((data ->> ''corretorId''))', t || '_corretor_idx', t);
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pessoas_notas_avaliacao_fk') then
    alter table public.pessoas_notas add constraint pessoas_notas_avaliacao_fk
      foreign key (id) references public.pessoas_avaliacoes (id) on delete cascade;
  end if;
end $$;

-- ---------- Permissões ----------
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
    return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes','imoveis','pessoas','metas','equipe','conteudo','operacaoTodos','kanbanTodos','comunicacao','pessoasGestao');
  end if;
  return p in ('diario','relatorios','agenda','conhecimento','treinamentos','ponto','vendas','contratos','angariacoes','kanban','clientes','imoveis','pessoas');
end $$;

-- Gere esta pessoa? (nunca a si mesmo)
create or replace function public.pessoas_gere(cor text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.pode('pessoasGestao') and coalesce(cor, '') <> coalesce(auth.uid()::text, '');
$$;
-- As notas do gestor desta avaliação já foram liberadas?
create or replace function public.pessoas_liberada(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pessoas_notas n where n.id = p_id and n.data ->> 'liberada' = 'true');
$$;
grant execute on function public.pessoas_gere(text) to authenticated;
revoke all on function public.pessoas_liberada(text) from public, anon, authenticated;

-- Confere um conjunto de notas: {"1": 3, "17": 4}
create or replace function public.pessoas_notas_ok(n jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(n) = 'object' and not exists (
    select 1 from jsonb_each_text(case when jsonb_typeof(n) = 'object' then n else '{}'::jsonb end) e
    where e.key !~ '^([1-9]|1[0-7])$' or e.value !~ '^[1-4]$');
$$;

-- ---------- Validação e carimbo ----------
create or replace function public.pessoas_guarda() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d    jsonb := coalesce(new.data, '{}'::jsonb);
  o    jsonb := case when tg_op = 'UPDATE' then old.data else null end;
  cor  text  := btrim(coalesce(d ->> 'corretorId', ''));
  eu   text  := coalesce(auth.uid()::text, '');
  gere boolean;
  av   jsonb;
  x    jsonb;
begin
  -- a pessoa avaliada não muda depois de criada
  if o is not null then cor := coalesce(o ->> 'corretorId', ''); end if;
  if cor !~ '^[0-9a-fA-F-]{36}$' or not exists (select 1 from public.perfis p where p.id = cor::uuid) then
    raise exception 'Escolha o corretor.' using errcode = '22023'; end if;
  gere := public.pessoas_gere(cor);
  if tg_op = 'INSERT' and eu <> '' and not gere and (tg_table_name <> 'pessoas_avaliacoes' or cor <> eu) then
    raise exception 'Seu acesso não permite este registro.' using errcode = '42501'; end if;
  d := d || jsonb_build_object('corretorId', cor);

  if tg_table_name in ('pessoas_avaliacoes', 'pessoas_reunioes', 'pessoas_feedbacks')
     and coalesce(d ->> 'data', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Informe a data.' using errcode = '22023'; end if;

  if tg_table_name = 'pessoas_avaliacoes' then
    d := jsonb_build_object('auto', '{}'::jsonb, 'comentario', '', 'enviada', false) || d;
    if gere then
      -- a gestão abre, muda a data e reabre; as respostas são só do corretor
      d := d || jsonb_build_object('auto', coalesce(o -> 'auto', '{}'::jsonb), 'comentario', coalesce(o -> 'comentario', '""'::jsonb), 'enviadaEm', o -> 'enviadaEm',
        'enviada', case when d ->> 'enviada' = 'false' then false else coalesce((o ->> 'enviada')::boolean, false) end);
    else
      if o ->> 'enviada' = 'true' then raise exception 'Esta autoavaliação já foi enviada. Peça à gestão para reabrir.' using errcode = '42501'; end if;
      if o is not null then d := d || jsonb_build_object('data', o -> 'data'); end if;
      if d ->> 'enviada' = 'true' then
        if (select count(*) from jsonb_object_keys(case when jsonb_typeof(d -> 'auto') = 'object' then d -> 'auto' else '{}'::jsonb end)) < 17 then
          raise exception 'Dê nota aos 17 pilares antes de enviar.' using errcode = '22023'; end if;
        d := d || jsonb_build_object('enviadaEm', (extract(epoch from now()) * 1000)::bigint);
      else d := d || '{"enviada": false}'; end if;
    end if;
    if not public.pessoas_notas_ok(d -> 'auto') then raise exception 'Notas inválidas: use de 1 a 4.' using errcode = '22023'; end if;
    if char_length(coalesce(d ->> 'comentario', '')) > 4000 then raise exception 'O comentário pode ter até 4000 caracteres.' using errcode = '22023'; end if;

  elsif tg_table_name = 'pessoas_notas' then
    select a.data into av from public.pessoas_avaliacoes a where a.id = new.id;
    if av is null or av ->> 'corretorId' <> cor then raise exception 'Avaliação não encontrada.' using errcode = '22023'; end if;
    if not public.pessoas_notas_ok(coalesce(d -> 'notas', '{}'::jsonb)) then raise exception 'Notas inválidas: use de 1 a 4.' using errcode = '22023'; end if;
    -- liberar só pela função pessoas_liberar
    if coalesce(current_setting('pessoas.liberar', true), '') <> '1' then
      d := d || jsonb_build_object('liberada', coalesce((o ->> 'liberada')::boolean, false), 'liberadaEm', o -> 'liberadaEm', 'reuniaoId', o -> 'reuniaoId');
    end if;

  elsif tg_table_name = 'pessoas_pdi' then
    if jsonb_typeof(d -> 'itens') is distinct from 'array' or jsonb_array_length(d -> 'itens') not between 1 and 3 then
      raise exception 'O PDI deve ter de 1 a 3 pilares.' using errcode = '22023'; end if;
    for x in select * from jsonb_array_elements(d -> 'itens') loop
      if coalesce(x ->> 'pilar', '') !~ '^([1-9]|1[0-7])$' then raise exception 'Pilar inválido.' using errcode = '22023'; end if;
      if coalesce(x ->> 'nota', '') !~ '^[1-4]?$' then raise exception 'Nota inválida.' using errcode = '22023'; end if;
      if jsonb_typeof(x -> 'acoes') is distinct from 'array' then raise exception 'Ações inválidas.' using errcode = '22023'; end if;
    end loop;
    if coalesce(d ->> 'inicio', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Informe o início do PDI.' using errcode = '22023'; end if;
    if coalesce(d ->> 'status', '') not in ('ativo', 'concluido') then d := d || '{"status": "ativo"}'; end if;
    if d ->> 'status' = 'ativo' and exists (select 1 from public.pessoas_pdi p where p.id <> new.id and p.data ->> 'corretorId' = cor and p.data ->> 'status' = 'ativo') then
      raise exception 'Este corretor já tem um PDI em andamento.' using errcode = '23505'; end if;
    -- nota no plano revela a avaliação: exige a origem quando houver nota
    if coalesce(d ->> 'avaliacaoId', '') <> '' then
      if not exists (select 1 from public.pessoas_avaliacoes a where a.id = d ->> 'avaliacaoId' and a.data ->> 'corretorId' = cor) then
        raise exception 'Avaliação do PDI não encontrada.' using errcode = '22023'; end if;
      d := d || jsonb_build_object('liberado', public.pessoas_liberada(d ->> 'avaliacaoId'));
    else
      if exists (select 1 from jsonb_array_elements(d -> 'itens') i where coalesce(i ->> 'nota', '') <> '') then
        raise exception 'Informe de qual avaliação vieram as notas do PDI.' using errcode = '22023'; end if;
      d := d || '{"liberado": true}';
    end if;

  elsif tg_table_name = 'pessoas_feedbacks' then
    if coalesce(d ->> 'tipo', '') not in ('reconhecimento', 'orientacao') then raise exception 'Escolha o tipo do feedback.' using errcode = '22023'; end if;
    if btrim(coalesce(d ->> 'texto', '')) = '' then raise exception 'Escreva o feedback.' using errcode = '22023'; end if;
  end if;

  if tg_op = 'INSERT' then
    d := d || jsonb_build_object('criadoPor', eu, 'criadoNome', coalesce((select nome from public.perfis where id = auth.uid()), ''), 'criadoTs', (extract(epoch from now()) * 1000)::bigint);
  else
    d := d || jsonb_build_object('criadoPor', o -> 'criadoPor', 'criadoNome', o -> 'criadoNome', 'criadoTs', o -> 'criadoTs');
  end if;
  new.data := d; new.atualizado_em := now(); new.atualizado_por := auth.uid();
  return new;
end $$;
revoke all on function public.pessoas_guarda() from public, anon, authenticated;

-- ---------- Avisos no sininho (e push) ----------
create or replace function public.pessoas_avisar(cor text, p_titulo text, p_texto text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if cor = coalesce(auth.uid()::text, '') or not exists (select 1 from public.perfis where id::text = cor and ativo) then return; end if;
  insert into public.notificacoes (usuario, tipo, titulo, texto, ator, ator_nome)
    values (cor::uuid, 'pessoas', left(p_titulo, 200), left(p_texto, 500), auth.uid(), coalesce((select nome from public.perfis where id = auth.uid()), 'Sistema'));
end $$;
revoke all on function public.pessoas_avisar(text, text, text) from public, anon, authenticated;

create or replace function public.pessoas_avisos() returns trigger
language plpgsql security definer set search_path = public as $$
declare cor text := new.data ->> 'corretorId';
begin
  if tg_table_name = 'pessoas_avaliacoes' then
    if tg_op = 'INSERT' then perform public.pessoas_avisar(cor, 'Faça sua autoavaliação dos 17 pilares', 'Ela será conversada na próxima reunião 1:1.');
    elsif old.data ->> 'enviada' = 'true' and new.data ->> 'enviada' = 'false' then perform public.pessoas_avisar(cor, 'Sua autoavaliação foi reaberta', 'Você já pode revisar e enviar de novo.');
    elsif old.data ->> 'enviada' = 'false' and new.data ->> 'enviada' = 'true' and coalesce(new.data ->> 'criadoPor', '') <> cor and coalesce(new.data ->> 'criadoPor', '') <> '' then
      perform public.pessoas_avisar(new.data ->> 'criadoPor', coalesce((select nome from public.perfis where id::text = cor), 'O corretor') || ' enviou a autoavaliação', 'Dê suas notas e marque a 1:1.');
    end if;
  elsif tg_table_name = 'pessoas_reunioes' then perform public.pessoas_avisar(cor, 'Sua reunião 1:1 foi registrada', 'Veja o foco e os compromissos combinados.');
  elsif tg_table_name = 'pessoas_feedbacks' then perform public.pessoas_avisar(cor, case when new.data ->> 'tipo' = 'reconhecimento' then 'Você recebeu um reconhecimento' else 'Você recebeu uma orientação' end, 'Abra Gestão de Pessoas para ler.');
  elsif tg_table_name = 'pessoas_pdi' and new.data ->> 'liberado' = 'true' then perform public.pessoas_avisar(cor, 'Seu PDI está disponível', 'Veja os pilares, as ações e a data de revisão.');
  end if;
  return new;
end $$;
revoke all on function public.pessoas_avisos() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['pessoas_avaliacoes', 'pessoas_notas', 'pessoas_pdi', 'pessoas_reunioes', 'pessoas_feedbacks'] loop
    execute format('drop trigger if exists pessoas_guarda on public.%I', t);
    execute format('create trigger pessoas_guarda before insert or update on public.%I for each row execute function public.pessoas_guarda()', t);
    execute format('drop trigger if exists pessoas_avisos on public.%I', t);
    execute format('drop policy if exists %I on public.%I', t || '_ler', t);
    execute format('drop policy if exists %I on public.%I', t || '_criar', t);
    execute format('drop policy if exists %I on public.%I', t || '_editar', t);
    execute format('drop policy if exists %I on public.%I', t || '_apagar', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.pessoas_gere(data ->> ''corretorId''))', t || '_criar', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.pessoas_gere(data ->> ''corretorId'')) with check (public.pessoas_gere(data ->> ''corretorId''))', t || '_editar', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.pessoas_gere(data ->> ''corretorId''))', t || '_apagar', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
create trigger pessoas_avisos after insert or update on public.pessoas_avaliacoes for each row execute function public.pessoas_avisos();
create trigger pessoas_avisos after insert on public.pessoas_reunioes for each row execute function public.pessoas_avisos();
create trigger pessoas_avisos after insert on public.pessoas_feedbacks for each row execute function public.pessoas_avisos();
create trigger pessoas_avisos after insert on public.pessoas_pdi for each row execute function public.pessoas_avisos();

-- ---------- Quem lê ----------
create policy pessoas_avaliacoes_ler on public.pessoas_avaliacoes for select to authenticated
  using (public.pessoas_gere(data ->> 'corretorId') or (public.pode('pessoas') and public.meu(data, 'corretorId')));
create policy pessoas_reunioes_ler on public.pessoas_reunioes for select to authenticated
  using (public.pessoas_gere(data ->> 'corretorId') or (public.pode('pessoas') and public.meu(data, 'corretorId')));
create policy pessoas_feedbacks_ler on public.pessoas_feedbacks for select to authenticated
  using (public.pessoas_gere(data ->> 'corretorId') or (public.pode('pessoas') and public.meu(data, 'corretorId')));
-- notas do gestor e PDI: o corretor só lê o que foi liberado
create policy pessoas_notas_ler on public.pessoas_notas for select to authenticated
  using (public.pessoas_gere(data ->> 'corretorId') or (public.pode('pessoas') and public.meu(data, 'corretorId') and data ->> 'liberada' = 'true'));
create policy pessoas_pdi_ler on public.pessoas_pdi for select to authenticated
  using (public.pessoas_gere(data ->> 'corretorId') or (public.pode('pessoas') and public.meu(data, 'corretorId') and data ->> 'liberado' = 'true'));

-- O corretor cria e preenche a própria autoavaliação
drop policy if exists pessoas_avaliacoes_minha_criar on public.pessoas_avaliacoes;
drop policy if exists pessoas_avaliacoes_minha_editar on public.pessoas_avaliacoes;
create policy pessoas_avaliacoes_minha_criar on public.pessoas_avaliacoes for insert to authenticated
  with check (public.pode('pessoas') and public.meu(data, 'corretorId'));
create policy pessoas_avaliacoes_minha_editar on public.pessoas_avaliacoes for update to authenticated
  using (public.pode('pessoas') and public.meu(data, 'corretorId')) with check (public.pode('pessoas') and public.meu(data, 'corretorId'));

-- ---------- Liberar as notas (depois da 1:1) ----------
create or replace function public.pessoas_liberar(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n public.pessoas_notas; a jsonb; r text; hoje text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD');
begin
  select * into n from public.pessoas_notas where id = p_id for update;
  if n.id is null or not public.pessoas_gere(n.data ->> 'corretorId') then raise exception 'Avaliação não encontrada ou sem permissão.' using errcode = '42501'; end if;
  if n.data ->> 'liberada' = 'true' then return n.data; end if;
  if (select count(*) from jsonb_object_keys(coalesce(n.data -> 'notas', '{}'::jsonb))) < 17 then
    raise exception 'Dê nota aos 17 pilares antes de liberar.' using errcode = '22023'; end if;
  select data into a from public.pessoas_avaliacoes where id = p_id;
  select m.id into r from public.pessoas_reunioes m
    where m.data ->> 'corretorId' = n.data ->> 'corretorId' and m.data ->> 'data' >= a ->> 'data' and m.data ->> 'data' <= hoje
    order by m.data ->> 'data' desc limit 1;
  if r is null then raise exception 'Registre a reunião 1:1 antes de liberar as notas.' using errcode = '22023'; end if;
  perform set_config('pessoas.liberar', '1', true);
  update public.pessoas_notas set data = data || jsonb_build_object('liberada', true, 'liberadaEm', (extract(epoch from now()) * 1000)::bigint, 'reuniaoId', r)
    where id = p_id returning * into n;
  perform set_config('pessoas.liberar', '', true);
  -- o gatilho recalcula "liberado" dos PDIs ligados a esta avaliação
  update public.pessoas_pdi set data = data where data ->> 'avaliacaoId' = p_id;
  perform public.pessoas_avisar(n.data ->> 'corretorId', 'Suas notas dos 17 pilares foram liberadas', 'Compare com a sua autoavaliação e veja o seu PDI.');
  return n.data;
end $$;

-- ---------- Marcar ação do PDI ou compromisso da 1:1 (corretor e gestão) ----------
create or replace function public.pessoas_marcar(p_origem text, p_id text, p_item int, p_acao int, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb; caminho text[];
begin
  if p_origem = 'pdi' then
    select data into d from public.pessoas_pdi where id = p_id for update; caminho := array['itens', p_item::text, 'acoes', p_acao::text, 'ok'];
  elsif p_origem = 'reuniao' then
    select data into d from public.pessoas_reunioes where id = p_id for update; caminho := array['compromissos', p_acao::text, 'ok'];
  else raise exception 'Origem inválida.' using errcode = '22023'; end if;
  if d is null or not (public.pessoas_gere(d ->> 'corretorId')
     or (public.pode('pessoas') and public.meu(d, 'corretorId') and (p_origem = 'reuniao' or d ->> 'liberado' = 'true'))) then
    raise exception 'Registro não encontrado ou sem permissão.' using errcode = '42501'; end if;
  if p_item < 0 or p_acao < 0 or d #> caminho[1:array_length(caminho, 1) - 1] is null then raise exception 'Item não encontrado.' using errcode = '22023'; end if;
  d := jsonb_set(d, caminho, to_jsonb(coalesce(p_ok, false)), true);
  if p_origem = 'pdi' then update public.pessoas_pdi set data = d where id = p_id; else update public.pessoas_reunioes set data = d where id = p_id; end if;
end $$;
revoke all on function public.pessoas_liberar(text), public.pessoas_marcar(text, text, int, int, boolean) from public, anon;
grant execute on function public.pessoas_liberar(text), public.pessoas_marcar(text, text, int, int, boolean) to authenticated;

-- ---------- Tempo real ----------
do $$
declare t text;
begin
  foreach t in array array['pessoas_avaliacoes', 'pessoas_notas', 'pessoas_pdi', 'pessoas_reunioes', 'pessoas_feedbacks'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
  end loop;
end $$;
