-- =====================================================================
-- Gestão de Pessoas · Pilares e PDI editáveis em Configurações (só o Master)
--
-- config/pessoas_pilares: {blocos: [nomes], pilares: [{n, nome, bloco, obj,
--   crit[], at, ev, comp, acoes[], meta, ativo}]}. Enquanto não existir, valem
--   os 17 pilares originais (gestao/pilares.js). Quem grava é só o Master
--   (regra que a tabela config já tem).
-- Cada avaliação guarda os números dos pilares que valiam quando foi aberta
--   ("pilares"): criar ou desativar um pilar não mexe nas avaliações antigas.
-- O PDI passa a aceitar até 5 pilares (o limite usado fica em config/pessoas).
-- Rodar depois de 20261229100000_pessoas.sql. Pode ser rodada mais de uma vez.
-- =====================================================================

create or replace function public.pessoas_pilares_padrao() returns jsonb
language sql immutable as $$ select jsonb_agg(n) from generate_series(1, 17) n; $$;

-- Pilares ativos agora: [1, 2, ...]
create or replace function public.pessoas_pilares_ativos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(distinct (x ->> 'n')::int) from public.config c,
      jsonb_array_elements(case when jsonb_typeof(c.data -> 'pilares') = 'array' then c.data -> 'pilares' else '[]'::jsonb end) x
    where c.id = 'pessoas_pilares' and x ->> 'n' ~ '^[1-9][0-9]?$' and coalesce(x ->> 'ativo', 'true') <> 'false'
  ), public.pessoas_pilares_padrao());
$$;
grant execute on function public.pessoas_pilares_ativos() to authenticated;

-- Confere um conjunto de notas: {"1": 3, "18": 4}
create or replace function public.pessoas_notas_ok(n jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(n) = 'object' and not exists (
    select 1 from jsonb_each_text(case when jsonb_typeof(n) = 'object' then n else '{}'::jsonb end) e
    where e.key !~ '^[1-9][0-9]?$' or e.value !~ '^[1-4]$');
$$;
-- Todos os pilares desta avaliação têm nota? (avaliações antigas, sem a lista: os 17 originais)
create or replace function public.pessoas_completa(n jsonb, p jsonb) returns boolean
language sql stable as $$
  select coalesce(jsonb_typeof(n) = 'object', false) and not exists (
    select 1 from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0 then p else public.pessoas_pilares_padrao() end) x
    where not (n ? x));
$$;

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
    -- a avaliação guarda os pilares que valiam quando foi aberta: mudar os pilares depois não altera as antigas
    d := (d - 'pilares') || jsonb_build_object('pilares', case when o is null then public.pessoas_pilares_ativos() else coalesce(o -> 'pilares', public.pessoas_pilares_padrao()) end);
    if gere then
      -- a gestão abre, muda a data e reabre; as respostas são só do corretor
      d := d || jsonb_build_object('auto', coalesce(o -> 'auto', '{}'::jsonb), 'comentario', coalesce(o -> 'comentario', '""'::jsonb), 'enviadaEm', o -> 'enviadaEm',
        'enviada', case when d ->> 'enviada' = 'false' then false else coalesce((o ->> 'enviada')::boolean, false) end);
    else
      if o ->> 'enviada' = 'true' then raise exception 'Esta autoavaliação já foi enviada. Peça à gestão para reabrir.' using errcode = '42501'; end if;
      if o is not null then d := d || jsonb_build_object('data', o -> 'data'); end if;
      if d ->> 'enviada' = 'true' then
        if not public.pessoas_completa(d -> 'auto', d -> 'pilares') then
          raise exception 'Dê nota a todos os pilares antes de enviar.' using errcode = '22023'; end if;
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
    if jsonb_typeof(d -> 'itens') is distinct from 'array' or jsonb_array_length(d -> 'itens') not between 1 and 5 then
      raise exception 'O PDI deve ter de 1 a 5 pilares.' using errcode = '22023'; end if;
    for x in select * from jsonb_array_elements(d -> 'itens') loop
      if coalesce(x ->> 'pilar', '') !~ '^[1-9][0-9]?$' then raise exception 'Pilar inválido.' using errcode = '22023'; end if;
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

create or replace function public.pessoas_avisos() returns trigger
language plpgsql security definer set search_path = public as $$
declare cor text := new.data ->> 'corretorId';
begin
  if tg_table_name = 'pessoas_avaliacoes' then
    if tg_op = 'INSERT' then perform public.pessoas_avisar(cor, 'Faça sua autoavaliação dos pilares', 'Ela será conversada na próxima reunião 1:1.');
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

create or replace function public.pessoas_liberar(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n public.pessoas_notas; a jsonb; r text; hoje text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD');
begin
  select * into n from public.pessoas_notas where id = p_id for update;
  select data into a from public.pessoas_avaliacoes where id = p_id;
  if n.id is null or not public.pessoas_gere(n.data ->> 'corretorId') then raise exception 'Avaliação não encontrada ou sem permissão.' using errcode = '42501'; end if;
  if n.data ->> 'liberada' = 'true' then return n.data; end if;
  if not public.pessoas_completa(n.data -> 'notas', a -> 'pilares') then
    raise exception 'Dê nota a todos os pilares antes de liberar.' using errcode = '22023'; end if;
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
  perform public.pessoas_avisar(n.data ->> 'corretorId', 'Suas notas dos pilares foram liberadas', 'Compare com a sua autoavaliação e veja o seu PDI.');
  return n.data;
end $$;
revoke all on function public.pessoas_liberar(text) from public, anon;
grant execute on function public.pessoas_liberar(text) to authenticated;
