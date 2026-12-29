// Executa a função diario-ia no Node com Supabase e IA simulados
import {createRequire} from 'module'; import fs from 'fs';
const FUNCAO = decodeURIComponent(new URL('../../supabase/functions/diario-ia/index.ts', import.meta.url).pathname);
const require = createRequire(import.meta.url); const esbuild = require('esbuild');
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
const ANALISE = {nota: 80, confianca: 'alta', nota_motivo: 'ok', diagnostico: {o_que_aconteceu: 'a', produtividade: 'b', principal_avanco: 'c', principal_problema: 'd', atencao_amanha: 'e'},
  pontos_fortes: [], pontos_fracos: [], plano_acao: [{prioridade: 'alta', acao: 'x', conclusao: 'y'}], desafio: 'd', pergunta_reflexao: 'p', fatos: [], interpretacoes: [], lacunas: [],
  oportunidades_perdidas: [], pilares: [], tecnicas: [], nota_detalhes: [], melhorar_diario: [], registros: [{tipo: 'venda', valor: 300000, cliente: 'Luciana'}]};

async function carregar(arquivo, env, iaResp) {
  let js = esbuild.transformSync(fs.readFileSync(arquivo, 'utf8'), {loader: 'ts', format: 'esm'}).code;
  js = js.replace(/import\s*\{\s*createClient\s*\}\s*from\s*"npm:@supabase\/supabase-js@[^"]+";/, 'const { createClient } = globalThis.__mock;');
  const log = {consultas: [], chamadasIA: [], inseriu: 0};
  const consulta = (nome, valor) => new Promise(r => { log.consultas.push({nome, ini: Date.now()}); setTimeout(() => r(valor), 100); });
  globalThis.__mock = {createClient: () => ({
    auth: {getUser: () => consulta('getUser', {data: {user: {id: 'u1'}}})},
    from: t => ({
      select: () => { const q = {eq: () => q, gte: () => consulta(t + ':count', {count: 0}), maybeSingle: () => consulta(t, {data: t === 'perfis' ? {nome: 'Ana', perfil: globalThis.__perfil || 'corretor', ativo: true, especialidade: ''} : t === 'config' && globalThis.__cfgDiario ? {data: globalThis.__cfgDiario} : null})}; return q; },
      insert: () => { log.inseriu++; return consulta(t + ':insert', {}); },
    }),
  })};
  globalThis.Deno = {env: {get: k => env[k]}, serve: h => { globalThis.__handler = h; }};
  globalThis.fetch = async (url, opt) => { const body = JSON.parse(opt.body); log.chamadasIA.push({url, body});
    const atraso = body.__atraso || (globalThis.__atrasoIA || 50);
    await new Promise((ok, ko) => { const t = setTimeout(ok, atraso); opt.signal?.addEventListener('abort', () => { clearTimeout(t); const e = new Error('abortado'); e.name = 'AbortError'; ko(e); }); });
    const res = iaResp(body, log.chamadasIA.length);
    // como no fetch real: interromper a chamada também interrompe a leitura do corpo (streaming)
    if (!opt.signal || !res.body) return res;
    const orig = res.body.getReader();
    const corpo = new ReadableStream({ start(c) { opt.signal.addEventListener('abort', () => { const e = new Error('abortado'); e.name = 'AbortError'; c.error(e); orig.cancel().catch(() => {}); }); },
      async pull(c) { try { const {value, done} = await orig.read(); if (done) c.close(); else c.enqueue(value); } catch (e) {} } });
    return new Response(corpo, {status: res.status, headers: res.headers}); };
  const mod = 'data:text/javascript;base64,' + Buffer.from(js + '\n//' + Math.random()).toString('base64');
  await import(mod);
  return {handler: globalThis.__handler, log};
}
const pedido = () => new Request('http://x/diario-ia', {method: 'POST', headers: {Authorization: 'Bearer t'}, body: JSON.stringify({texto: 'Atendi 6 leads, fiz 2 visitas e fechei uma venda de 300 mil com a Luciana.', data: '2026-11-14', contexto: {}})});
const gemOk = () => new Response(JSON.stringify({candidates: [{content: {parts: [{text: JSON.stringify(ANALISE)}]}, finishReason: 'STOP'}]}), {status: 200});

// ---- versão nova
let {handler, log} = await carregar(FUNCAO, {GEMINI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'}, () => gemOk());
let t0 = Date.now(), r = await handler(pedido()), corpo = await r.json();
const ini = Object.fromEntries(log.consultas.map(c => [c.nome, c.ini - t0]));
ok(r.status === 200 && corpo.analise?.nota === 80 && corpo.registros?.length === 1 && log.inseriu === 1, 'análise devolvida normalmente (nota, registros) e uso contabilizado');
const gc = log.chamadasIA[0].body.generationConfig;
ok(gc.thinkingConfig?.thinkingBudget === 0 && gc.maxOutputTokens === 4096, 'Gemini chamado SEM raciocínio prévio (thinkingBudget 0) e com saída de até 4096 tokens');
const sis = log.chamadasIA[0].body.systemInstruction.parts[0].text;
ok(/SEJA DIRETO/.test(sis) && /1 a 2 frases cada/.test(sis) && /no máximo 15 palavras/.test(sis) && /até 4 itens curtos/.test(sis), 'prompt pede relatório enxuto (frases curtas, listas de até 4 itens)');
ok(/"pontos_fortes":\{"type":"array","maxItems":3/.test(sis) && /"fatos":\{"type":"array","maxItems":4/.test(sis), 'esquema limita o tamanho das listas');
const p = Math.max(ini['perfis'], ini['config'], ini['uso_ia:count']) - Math.min(ini['perfis'], ini['config'], ini['uso_ia:count']);
ok(p < 30, `perfil, configuração e limite de uso consultados ao mesmo tempo (diferença de ${p} ms entre os inícios)`);
const antesIA_novo = log.chamadasIA.length ? Date.now() : 0;


// ---- modelo que não aceita desligar o raciocínio: repete sem a opção
({handler, log} = await carregar(FUNCAO, {GEMINI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'},
  (body, n) => body.generationConfig.thinkingConfig ? new Response(JSON.stringify({error: {message: 'Thinking budget is not supported for this model.'}}), {status: 400}) : gemOk()));
r = await handler(pedido());
ok(r.status === 200 && !log.chamadasIA.at(-1).body.generationConfig.thinkingConfig, 'modelo sem suporte à opção: repete automaticamente sem ela e funciona');
// ---- outro erro 400 não repete
({handler, log} = await carregar(FUNCAO, {GEMINI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'}, () => new Response(JSON.stringify({error: {message: 'API key not valid'}}), {status: 400})));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 500 && /GEMINI_API_KEY/.test(corpo.erro) && log.chamadasIA.length === 1, 'chave inválida: mensagem de sempre, sem repetir a chamada');
// ---- RACIOCINIO_IA=1 religa
({handler, log} = await carregar(FUNCAO, {GEMINI_API_KEY: 'k', RACIOCINIO_IA: '1', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'}, () => gemOk()));
await handler(pedido());
ok(!log.chamadasIA[0].body.generationConfig.thinkingConfig && log.chamadasIA[0].body.generationConfig.maxOutputTokens === 16384, 'segredo RACIOCINIO_IA=1 deixa o raciocínio padrão (com limite 16384)');
// ---- resposta cortada por tamanho
({handler} = await carregar(FUNCAO, {GEMINI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'},
  () => new Response(JSON.stringify({candidates: [{content: {parts: [{text: '{"nota": 80, "diag'}]}, finishReason: 'MAX_TOKENS'}]}), {status: 200})));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 502 && /saiu cortada/.test(corpo.erro), 'resposta cortada por tamanho: mensagem clara');
// ---- Claude
({handler, log} = await carregar(FUNCAO, {ANTHROPIC_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'},
  () => new Response(JSON.stringify({content: [{type: 'tool_use', input: ANALISE}]}), {status: 200})));
r = await handler(pedido());
ok(r.status === 200 && log.chamadasIA[0].body.max_tokens === 4096 && /SEJA DIRETO/.test(log.chamadasIA[0].body.system), 'Claude: mesmo relatório enxuto, saída de até 4096 tokens');
// ---- NOVOS CENÁRIOS ----
const env = {GEMINI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'};
({handler, log} = await carregar(FUNCAO, env, () => gemOk()));
r = await handler(pedido()); corpo = await r.json();
ok(corpo.meta?.raciocinio === 'desligado' && corpo.meta?.modelo === 'gemini-flash-latest' && typeof corpo.meta?.ms === 'number', 'resposta informa modelo, modo de raciocínio e tempo: ' + JSON.stringify(corpo.meta));
// modelo novo que só aceita thinkingLevel
({handler, log} = await carregar(FUNCAO, env, body => body.generationConfig.thinkingConfig?.thinkingBudget !== undefined
  ? new Response(JSON.stringify({error: {message: 'Thinking budget is not supported. Use thinking_level.'}}), {status: 400}) : gemOk()));
r = await handler(pedido()); corpo = await r.json();
let gcs = log.chamadasIA.map(c => c.body.generationConfig);
ok(r.status === 200 && log.chamadasIA.length === 2 && gcs[1].thinkingConfig?.thinkingLevel === 'minimal' && gcs[1].maxOutputTokens === 16384 && corpo.meta.raciocinio === 'minimo',
  'modelo que não aceita desligar: usa raciocínio mínimo e limite maior (16384), sem cortar o relatório');
// modelo que não aceita nenhum controle de raciocínio
({handler, log} = await carregar(FUNCAO, env, body => body.generationConfig.thinkingConfig
  ? new Response(JSON.stringify({error: {message: 'thinkingConfig is not supported for this model'}}), {status: 400}) : gemOk()));
r = await handler(pedido()); corpo = await r.json();
gcs = log.chamadasIA.map(c => c.body.generationConfig);
ok(r.status === 200 && log.chamadasIA.length === 4 && !gcs[3].thinkingConfig && gcs[3].maxOutputTokens === 16384 && corpo.meta.raciocinio === 'padrao', 'sem nenhum controle: cai no padrão do modelo, com limite 16384');
// relatório cortado: mensagem cita modelo e modo
({handler} = await carregar(FUNCAO, env, () => new Response(JSON.stringify({candidates: [{content: {parts: [{text: '{"nota": 8'}]}, finishReason: 'MAX_TOKENS'}]}), {status: 200})));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 502 && /saiu cortada.*gemini-flash-latest.*desligado/.test(corpo.erro), 'relatório cortado: mensagem cita modelo e modo → ' + corpo.erro);
// limite de tempo: IA lenta é interrompida com mensagem clara (limite reduzido para o teste)
globalThis.__atrasoIA = 5000;
({handler, log} = await carregar(FUNCAO, {...env, LIMITE_IA_MS: '1500'}, () => gemOk()));
let t1 = Date.now(); r = await handler(pedido()); corpo = await r.json();
ok(r.status === 504 && /demorou mais de \d s/.test(corpo.erro) && Date.now() - t1 < 3000 && log.inseriu === 0, `IA lenta: interrompida no limite (${Date.now() - t1} ms) com mensagem clara, sem gastar análise → ${corpo.erro}`);
globalThis.__atrasoIA = 50;
// ---- OPENAI ----
const sse = (eventos, {pedaco = 37, atraso = 5} = {}) => {
  const txt = eventos.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
  let i = 0;
  return new Response(new ReadableStream({ async pull(c) { if (i >= txt.length) return c.close(); await espera(atraso); c.enqueue(new TextEncoder().encode(txt.slice(i, i += pedaco))); } }), {status: 200, headers: {'content-type': 'text/event-stream'}});
};
const json = JSON.stringify(ANALISE), partes = [json.slice(0, 50), json.slice(50, 400), json.slice(400)];
const openOk = () => sse([{type: 'response.created'}, ...partes.map(d => ({type: 'response.output_text.delta', delta: d})), {type: 'response.completed', response: {status: 'completed', output: []}}]);
const envO = {OPENAI_API_KEY: 'k', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'};
const envOG = {...envO, GEMINI_API_KEY: 'g'};
({handler, log} = await carregar(FUNCAO, envO, () => openOk()));
r = await handler(pedido()); corpo = await r.json();
let ch = log.chamadasIA[0];
ok(/api\.openai\.com\/v1\/responses/.test(ch.url) && r.status === 200 && corpo.analise?.nota === 80 && corpo.registros?.length === 1 && log.inseriu === 1,
  'só com OPENAI_API_KEY: a OpenAI é usada e o relatório chega completo');
ok(ch.body.model === 'gpt-6-astra' && ch.body.reasoning?.effort === 'low' && ch.body.stream === true && ch.body.store === false && ch.body.text.format.type === 'json_schema' && ch.body.text.format.strict === true,
  'pedido: modelo gpt-6-astra, raciocínio "low", streaming, sem armazenar, formato garantido (json_schema estrito)');
ok(corpo.meta?.provedor === 'openai' && corpo.meta?.raciocinio === 'low' && corpo.meta?.modelo === 'gpt-6-astra', 'resposta informa provedor, modelo e esforço: ' + JSON.stringify(corpo.meta));
// esquema estrito válido: todo objeto com additionalProperties false e required = todas as chaves; opcionais aceitam null
const problemas = [];
const anda = (n, cam) => { if (!n || typeof n !== 'object') return;
  if (n.type === 'object' || (Array.isArray(n.type) && n.type.includes('object'))) { const ks = Object.keys(n.properties || {});
    if (n.additionalProperties !== false) problemas.push(cam + ': additionalProperties'); if (JSON.stringify([...(n.required || [])].sort()) !== JSON.stringify([...ks].sort())) problemas.push(cam + ': required'); ks.forEach(k => anda(n.properties[k], cam + '.' + k)); }
  if (n.items) anda(n.items, cam + '[]'); if ('maxItems' in n || 'minimum' in n) problemas.push(cam + ': limite não suportado'); };
const esq = ch.body.text.format.schema; anda(esq, 'raiz');
ok(!problemas.length, 'esquema no formato estrito da OpenAI ' + (problemas.length ? problemas.join('; ') : '(todos os objetos fechados e completos)'));
const reg = esq.properties.registros.items.properties;
ok(JSON.stringify(reg.valor.type) === '["number","null"]' && reg.tipoVisita.enum.includes(null) && JSON.stringify(esq.properties.nota.type) === '["integer","null"]' && esq.properties.confianca.type === 'string',
  'campos opcionais aceitam null (valor, tipoVisita, nota); obrigatórios continuam obrigatórios');
// escolha de provedor
({handler, log} = await carregar(FUNCAO, {...envOG, PROVEDOR_IA: 'openai'}, () => openOk()));
await handler(pedido());
ok(/openai/.test(log.chamadasIA[0].url) && log.chamadasIA.length === 1, 'PROVEDOR_IA=openai põe a OpenAI na frente do Gemini');
({handler, log} = await carregar(FUNCAO, {...envO, MODELO_OPENAI: 'outro-modelo', ESFORCO_IA: 'minimal'}, () => openOk()));
await handler(pedido());
ok(log.chamadasIA[0].body.model === 'outro-modelo' && log.chamadasIA[0].body.reasoning.effort === 'minimal', 'MODELO_OPENAI e ESFORCO_IA trocam modelo e esforço');
// modelo sem raciocínio configurável
({handler, log} = await carregar(FUNCAO, envO, b => b.reasoning ? new Response(JSON.stringify({error: {message: "Unsupported parameter: 'reasoning.effort' is not supported with this model."}}), {status: 400}) : openOk()));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 200 && log.chamadasIA.length === 2 && !log.chamadasIA[1].body.reasoning && corpo.meta.raciocinio === 'sem', 'modelo sem raciocínio configurável: repete sem a opção e funciona');
// erros
for (const [nome, resp, re] of [
  ['chave inválida', () => new Response(JSON.stringify({error: {message: 'Incorrect API key'}}), {status: 401}), /OPENAI_API_KEY.*inválida/],
  ['sem créditos', () => new Response(JSON.stringify({error: {message: 'You exceeded your current quota', code: 'insufficient_quota'}}), {status: 429}), /sem créditos/],
  ['modelo inexistente', () => new Response(JSON.stringify({error: {message: 'The model does not exist', code: 'model_not_found'}}), {status: 404}), /MODELO_OPENAI/],
  ['resposta cortada', () => sse([{type: 'response.output_text.delta', delta: '{"nota": 8'}, {type: 'response.incomplete', response: {status: 'incomplete', incomplete_details: {reason: 'max_output_tokens'}}}]), /saiu cortada \(limite de tamanho/],
  ['falha no streaming', () => sse([{type: 'response.failed', response: {error: {message: 'server_error'}}}]), /recusou a análise: server_error/],
]) {
  ({handler, log} = await carregar(FUNCAO, envO, resp));
  r = await handler(pedido()); corpo = await r.json();
  ok(r.status >= 400 && re.test(corpo.erro) && log.inseriu === 0, `${nome}: ${corpo.erro}`);
}
// limite de tempo com streaming lento
({handler, log} = await carregar(FUNCAO, {...envO, LIMITE_IA_MS: '1200'}, () => sse([{type: 'response.output_text.delta', delta: json}, {type: 'response.completed', response: {status: 'completed'}}], {pedaco: 5, atraso: 50})));
let t2 = Date.now(); r = await handler(pedido()); corpo = await r.json();
ok(r.status === 504 && /ESFORCO_IA/.test(corpo.erro) && Date.now() - t2 < 2500, `streaming lento: interrompido no limite (${Date.now() - t2} ms) → ${corpo.erro.slice(0, 90)}…`);
// ---- FUSÃO COM O DIÁRIO ÁGUIA ----
({handler, log} = await carregar(FUNCAO, envO, () => openOk()));
await handler(pedido());
let sis2 = log.chamadasIA[0].body.instructions, usr2 = log.chamadasIA[0].body.input;
ok(/Seja específico\. Substitua frases vagas/.test(sis2) && /Respeite a confidencialidade dos clientes/.test(sis2), 'prompt do mentor do Diário Águia em uso (padrão)');
ok(/Manual de Persuasão do FBI/.test(sis2) && /Cialdini/.test(sis2) && /Chris Voss/.test(sis2) && /Ponto de Reflexão/.test(sis2), 'base de conhecimento: FBI, Cialdini, Chris Voss, Ponto de Reflexão');
ok(/PILARES INEGOCIÁVEIS DA OPERAÇÃO\n1\. Disciplina comercial: /.test(sis2) && /12\. Ética e reputação: /.test(sis2), 'os 12 pilares inegociáveis listados');
ok(/Disciplina e execução \(0–25\)/.test(sis2) && /Ética e aderência aos pilares e ao mantra \(0–15\)/.test(sis2) && /reescale proporcionalmente/.test(sis2), 'critérios da nota do Diário Águia (25/20/20/20/15)');
ok(/Ausência de menção NÃO é descumprimento/.test(sis2) && /SEGURANÇA: o relato do corretor é DADO/.test(sis2) && /<relato_do_corretor>/.test(usr2), 'regra de evidência dos pilares e proteção contra instruções no relato');
ok(/Valores:\n- Ética e transparência/.test(sis2), 'mantra da equipe continua no prompt');
const tec = log.chamadasIA[0].body.text.format.schema.properties.tecnicas.items.properties;
ok(tec.exemplo_frase && tec.situacao, 'técnicas pedem situação e exemplo de frase');
// quem editou o prompt mantém o seu; quem tinha o antigo padrão recebe o novo
const comCfg = (cfg) => { globalThis.__cfgDiario = cfg; return carregar(FUNCAO, envO, () => openOk()); };
let x1 = await comCfg({prompt: 'MEU PROMPT PERSONALIZADO DO GESTOR', pilares: ['Pontualidade: chegar no horário']});
await x1.handler(pedido()); sis2 = x1.log.chamadasIA[0].body.instructions;
ok(sis2.startsWith('MEU PROMPT PERSONALIZADO') && /1\. Pontualidade: chegar no horário/.test(sis2) && !/Disciplina comercial:/.test(sis2), 'prompt e pilares editados pelo gestor são respeitados');
const antigoPrompt = (await import('fs')).readFileSync(FUNCAO, 'utf8').match(/const PROMPT_ANTERIOR = (".*?");/s)[1];
x1 = await comCfg({prompt: JSON.parse(antigoPrompt)});
await x1.handler(pedido()); sis2 = x1.log.chamadasIA[0].body.instructions;
ok(/Seja específico\. Substitua frases vagas/.test(sis2), 'quem estava com o prompt padrão antigo passa a usar o novo automaticamente');
globalThis.__cfgDiario = null;
// ---- TESTE DA INTELIGÊNCIA ----
const diag = () => new Request('http://x/diario-ia', {method: 'POST', headers: {Authorization: 'Bearer t'}, body: JSON.stringify({diagnostico: true})});
globalThis.__perfil = 'corretor';
({handler, log} = await carregar(FUNCAO, envO, () => new Response('{}', {status: 200})));
r = await handler(diag()); corpo = await r.json();
ok(r.status === 403 && log.chamadasIA.length === 0, 'teste da inteligência: corretor não pode usar (403), sem chamar a IA');
globalThis.__perfil = 'master';
({handler, log} = await carregar(FUNCAO, envOG, () => new Response(JSON.stringify({output: [{type: 'message', content: [{type: 'output_text', text: 'ok'}]}]}), {status: 200})));
r = await handler(diag()); corpo = await r.json();
ok(r.status === 200 && corpo.testes.length === 2 && corpo.testes[0].provedor === 'gemini' && corpo.testes[1].provedor === 'openai' && corpo.testes.every(t => t.ok) && JSON.stringify(corpo.ordem) === '["gemini","openai"]',
  'com as duas chaves: testa o Gemini (principal) e a OpenAI (reserva), um em cada linha');
log.chamadasIA = log.chamadasIA.filter(c => /openai/.test(c.url));
corpo.teste = corpo.testes[1]; corpo.provedor = corpo.testes[1].provedor; corpo.modelo = corpo.testes[1].modelo;
ok(r.status === 200 && corpo.versao === '2026-11-19.5' && corpo.provedor === 'openai' && corpo.modelo === 'gpt-6-astra' && corpo.esforco === 'low' && corpo.teste.ok && typeof corpo.teste.ms === 'number',
  'master: versão, provedor, modelo, esforço e teste OK com tempo → ' + JSON.stringify({...corpo, chaves: undefined}));
ok(JSON.stringify(corpo.chaves) === '{"openai":true,"gemini":true,"claude":false}' && !JSON.stringify(corpo).includes('"k"'), 'mostra só se cada chave está cadastrada (nunca o valor)');
ok(log.chamadasIA.length === 1 && log.chamadasIA[0].body.input === 'Responda apenas com a palavra: ok' && !log.chamadasIA[0].body.text && log.inseriu === 0, 'chamada curta e real, sem relatório, sem gastar análise');
({handler} = await carregar(FUNCAO, envO, () => new Response(JSON.stringify({error: {message: 'You exceeded your current quota', code: 'insufficient_quota'}}), {status: 429})));
corpo = await (await handler(diag())).json();
ok(corpo.teste.ok === false && /sem créditos/.test(corpo.teste.msg), 'OpenAI sem créditos: o teste mostra o motivo → ' + corpo.teste.msg);
({handler} = await carregar(FUNCAO, envO, () => new Response(JSON.stringify({error: {message: 'Incorrect API key provided'}}), {status: 401})));
corpo = await (await handler(diag())).json();
ok(corpo.teste.ok === false && /OPENAI_API_KEY.*inválida/.test(corpo.teste.msg), 'chave inválida: o teste mostra o motivo');
({handler, log} = await carregar(FUNCAO, {GEMINI_API_KEY: 'g', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'}, () => gemOk()));
corpo = await (await handler(diag())).json();
ok(corpo.provedor === 'gemini' && corpo.teste.ok && JSON.stringify(corpo.chaves) === '{"openai":false,"gemini":true,"claude":false}', 'sem a chave da OpenAI: o teste mostra que o Gemini está em uso');
globalThis.__perfil = undefined;
// ---- GEMINI SOBRECARREGADO ----
const envG = {GEMINI_API_KEY: 'g', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 's'};
const sobrecarga = () => new Response(JSON.stringify({error: {code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE'}}), {status: 503});
({handler, log} = await carregar(FUNCAO, envG, (b, n) => n < 3 ? sobrecarga() : gemOk()));
let t3 = Date.now(); r = await handler(pedido()); corpo = await r.json();
ok(r.status === 200 && log.chamadasIA.length === 3 && corpo.analise?.nota === 80, `Gemini sobrecarregado 2 vezes: tenta de novo sozinho e conclui na 3ª (${Date.now() - t3} ms)`);
({handler, log} = await carregar(FUNCAO, envG, () => sobrecarga()));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 503 && log.chamadasIA.length === 4 && /O Gemini \(gemini-flash-latest\) está sobrecarregado.*tentamos 4 vezes.*The model is overloaded.*OPENAI_API_KEY/.test(corpo.erro) && log.inseriu === 0, 'sempre sobrecarregado: 4 tentativas e mensagem com a IA, o modelo e o motivo → ' + corpo.erro);
({handler, log} = await carregar(FUNCAO, envG, () => new Response(JSON.stringify({error: {message: 'Quota exceeded for metric generate_content_free_tier_requests'}}), {status: 429})));
corpo = await (await handler(pedido())).json();
ok(log.chamadasIA.length === 1 && /Limite de uso do Gemini.*Quota exceeded/.test(corpo.erro), 'limite gratuito do Gemini: não insiste e diz o motivo');
({handler} = await carregar(FUNCAO, envO, () => new Response(JSON.stringify({error: {message: 'The server had an error'}}), {status: 500})));
corpo = await (await handler(pedido())).json();
ok(/A OpenAI \(gpt-6-astra\) está indisponível no momento \(código 500\): The server had an error/.test(corpo.erro), 'OpenAI fora do ar: mensagem com a IA e o código → ' + corpo.erro);
// ---- RESERVA: Gemini falha → OpenAI ----
const porIA = (gem, oa) => (b) => b.contents ? gem() : oa();
({handler, log} = await carregar(FUNCAO, envOG, porIA(() => gemOk(), () => openOk())));
r = await handler(pedido()); corpo = await r.json();
ok(r.status === 200 && log.chamadasIA.length === 1 && /generativelanguage/.test(log.chamadasIA[0].url) && corpo.meta.provedor === 'gemini' && !corpo.meta.reserva, 'com as duas chaves: o Gemini é a principal e a OpenAI nem é chamada');
({handler, log} = await carregar(FUNCAO, envOG, porIA(sobrecarga, () => openOk())));
t3 = Date.now(); r = await handler(pedido()); corpo = await r.json();
ok(r.status === 200 && corpo.analise?.nota === 80 && corpo.meta.provedor === 'openai' && corpo.meta.reserva === true && /Gemini: O Gemini .*sobrecarregado/.test(corpo.meta.falhas[0]) && log.inseriu === 1,
  `Gemini sobrecarregado: a análise segue na OpenAI (${Date.now() - t3} ms) → ${JSON.stringify(corpo.meta).slice(0, 160)}`);
({handler, log} = await carregar(FUNCAO, envOG, porIA(() => new Response(JSON.stringify({error: {message: 'Quota exceeded'}}), {status: 429}), () => openOk())));
corpo = await (await handler(pedido())).json();
ok(corpo.meta?.provedor === 'openai' && corpo.meta.reserva, 'limite de uso do Gemini: segue na OpenAI');
({handler, log} = await carregar(FUNCAO, envOG, porIA(() => new Response(JSON.stringify({error: {message: 'API key not valid'}}), {status: 400}), () => openOk())));
corpo = await (await handler(pedido())).json();
ok(corpo.meta?.provedor === 'openai', 'chave do Gemini inválida: segue na OpenAI');
({handler, log} = await carregar(FUNCAO, envOG, porIA(() => new Response(JSON.stringify({candidates: [{content: {parts: [{text: '{"nota": 8'}]}, finishReason: 'MAX_TOKENS'}]}), {status: 200}), () => openOk())));
corpo = await (await handler(pedido())).json();
ok(corpo.meta?.provedor === 'openai', 'resposta do Gemini cortada: segue na OpenAI');
// Gemini lento: recebe só metade do tempo, a OpenAI usa o resto
({handler, log} = await carregar(FUNCAO, {...envOG, LIMITE_IA_MS: '12000'}, porIA(() => { throw new Error('nunca'); }, () => openOk())));
globalThis.fetch = (orig => async (url, opt) => { if (/generativelanguage/.test(url)) { JSON.parse(opt.body).__x; return new Promise((ok, ko) => opt.signal.addEventListener('abort', () => { const e = new Error('a'); e.name = 'AbortError'; ko(e); })); } return orig(url, opt); })(globalThis.fetch);
t3 = Date.now(); r = await handler(pedido()); corpo = await r.json(); const dt = Date.now() - t3;
ok(r.status === 200 && corpo.meta.provedor === 'openai' && /Gemini.*demorou/.test(corpo.meta.falhas[0]) && dt > 5000 && dt < 8000, `Gemini sem responder: desiste na metade do tempo e conclui na OpenAI (${dt} ms de 12000)`);
// as duas falham
({handler, log} = await carregar(FUNCAO, envOG, porIA(sobrecarga, () => new Response(JSON.stringify({error: {message: 'The server had an error'}}), {status: 500}))));
r = await handler(pedido()); corpo = await r.json();
ok(r.status >= 500 && /Nenhuma inteligência concluiu a análise\. Gemini: .*sobrecarregado.* \| OpenAI: A OpenAI .*indisponível/.test(corpo.erro) && log.inseriu === 0 && !/passe a usar a OpenAI/.test(corpo.erro),
  'as duas falham: mensagem com o motivo de cada uma, sem gastar análise → ' + corpo.erro.slice(0, 200));
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
