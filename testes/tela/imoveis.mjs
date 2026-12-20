// Teste de navegador do menu Imóveis (CRM): lista, cadastro, alerta de andar/apartamento, fotos, SEO e informações internas
// Supabase simulado com as mesmas regras dos gatilhos imoveis_guarda / imoveis_interno_guarda (migração 20261221100000_imoveis.sql)
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
import fs from 'fs'; import os from 'os'; import path from 'path';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'imoveis-'));
['sala', 'cozinha', 'fachada', 'quarto'].forEach(n => fs.copyFileSync('foto-exemplo.png', `${TMP}/${n}.png`));
fs.writeFileSync(TMP + '/planta.pdf', '%PDF-1.4');
const PNG = fs.readFileSync('foto-exemplo.png');

const SEED = ids => ({
  imoveis: [
    {id: 'm1', data: {codigo: 'AP0007', finalidade: 'venda', tipo: 'Apartamento', status: 'disponivel', titulo: 'Apartamento à venda com 3 quartos em Gleba Palhano, Londrina',
      endereco: {cep: '86050-000', logradouro: 'Av. Ayrton Senna da Silva', numero: '1200', bairro: 'Gleba Palhano', cidade: 'Londrina', uf: 'PR'}, valorVenda: 850000, condominio: 980, quartos: 3, suites: 1, vagas: 2, areaUtil: 98,
      corretorId: ids.ana, corretorNome: 'Ana Ribeiro', criadoPor: ids.ana, criadoNome: 'Ana Ribeiro', criadoTs: Date.parse('2026-11-03T10:00:00-03:00'),
      fotos: [{id: 'f1', path: 'm1/a.jpg', largura: 1600, altura: 1200}, {id: 'f2', path: 'm1/b.jpg', largura: 1600, altura: 1200}]}},
    {id: 'm2', data: {codigo: 'CA0008', finalidade: 'aluguel', tipo: 'Casa', status: 'disponivel', titulo: 'Casa para alugar com 2 quartos em Centro, Cambé',
      endereco: {cep: '86180-000', logradouro: 'Rua Pará', numero: '45', bairro: 'Centro', cidade: 'Cambé', uf: 'PR'}, valorAluguel: 2200, condominio: 0, condominioIsento: true, quartos: 2,
      corretorId: ids.bruno, corretorNome: 'Bruno Castro', criadoPor: ids.bruno, criadoNome: 'Bruno Castro', criadoTs: Date.parse('2026-11-08T10:00:00-03:00'), fotos: []}}],
  interno: [{id: 'm1', data: {proprietarios: ['c1'], exclusividade: 'sim', exclusividadeDias: 120, exclusividadeInicio: '2026-11-01', unidade: '1203', andar: '12'}},
            {id: 'm2', data: {proprietarios: [], exclusividade: 'nao'}}],
  clientes: [{id: 'c1', data: {tipo: 'pf', nome: 'Mariana Souza Lima', cpf: '529.982.247-25', documento: '52998224725', telefone: '(43) 99911-2233', corretorId: ids.ana, criadoPor: ids.ana, criadoTs: 1, documentos: []}},
             {id: 'c2', data: {tipo: 'pf', nome: 'Roberto Alves', telefone: '(43) 98888-1111', corretorId: ids.ana, criadoPor: ids.ana, criadoTs: 2, documentos: []}}]
});
const instala = (page, seed) => page.evaluate(seed => {
  const im = new Map(seed.imoveis.map(r => [r.id, r])), it = new Map(seed.interno.map(r => [r.id, r])), cl = new Map(seed.clientes.map(r => [r.id, r]));
  window.__im = im; window.__it = it; window.__arquivos = {};
  const dono = r => ME.perfil !== 'corretor' || r.data.corretorId === ME.id || r.data.criadoPor === ME.id;
  let seq = 8;
  const PRE = {Apartamento: 'AP', Casa: 'CA', Terreno: 'TE'};
  const guarda = (id, data, old) => {
    const d = {...data};
    if (!d.titulo) return {data: null, error: {code: '22023', message: 'Informe o título do anúncio.'}};
    let cod = String(d.codigo || old?.data.codigo || '').toUpperCase(); if (!cod) cod = (PRE[d.tipo] || 'IM') + String(++seq).padStart(4, '0');
    if ([...im.values()].some(x => x.id !== id && String(x.data.codigo).toUpperCase() === cod)) return {data: null, error: {code: '23505', message: `Já existe um imóvel com o código ${cod}.`}};
    const cor = ME.perfil !== 'corretor' && d.corretorId ? d.corretorId : old ? old.data.corretorId : ME.id;
    if (d.condominioIsento) d.condominio = 0;
    Object.assign(d, {codigo: cod, corretorId: cor, corretorNome: list('corretores').find(c => c.id === cor)?.nome || '', status: d.status || 'disponivel'},
      old ? {criadoPor: old.data.criadoPor, criadoNome: old.data.criadoNome, criadoTs: old.data.criadoTs, fotos: old.data.fotos || []} : {criadoPor: ME.id, criadoNome: ME.nome, criadoTs: Date.now(), fotos: []});
    im.set(id, {id, data: d}); return {data: [{id, data: d}], error: null};
  };
  const lista = (m, f = () => true) => ({then: (a, b) => Promise.resolve({data: [...m.values()].filter(f).map(r => ({id: r.id, data: r.data})), error: null}).then(a, b)});
  const fromOrig = window.__fake.from;
  window.__fake.from = t => {
    if (t === 'imoveis') return {
      select: () => lista(im),
      insert: ({id, data}) => { window.__log.push(['insert', 'imoveis', data]); return {select: async () => guarda(id, data, null)}; },
      update: ({data}) => ({eq: (_, id) => { window.__log.push(['update', 'imoveis', data]); return {select: async () => { const old = im.get(id); if (!old || !dono(old)) return {data: [], error: {code: '42501', message: 'row-level security'}}; return guarda(id, data, old); }}; }}),
      delete: () => ({eq: async (_, id) => { window.__log.push(['delete', 'imoveis', id]); im.delete(id); it.delete(id); return {error: null}; }})};
    if (t === 'imoveis_interno') return {
      select: () => lista(it, r => im.get(r.id) && dono(im.get(r.id))),
      upsert: async ({id, data}) => { window.__log.push(['upsert', 'imoveis_interno', data]);
        if (!['sim', 'nao'].includes(data.exclusividade)) return {error: {code: '22023', message: 'Informe a representação: com ou sem exclusividade.'}};
        it.set(id, {id, data}); return {error: null}; }};
    if (t === 'clientes') return {select: () => lista(cl, r => dono(r))};
    return fromOrig(t);
  };
  const rpcOrig = window.__fake.rpc;
  window.__fake.rpc = async (fn, a) => {
    window.__log.push(['rpc', fn, a]);
    const r = im.get(a?.p_id);
    if (fn === 'imovel_foto_registrar') { if (!window.__arquivos[a.p_foto.path]) return {data: null, error: {code: '22023', message: 'A foto não chegou ao servidor.'}};
      if ((r.data.fotos || []).length >= 15) return {data: null, error: {code: '22023', message: 'Cada imóvel pode ter até 15 fotos.'}};
      const f = {id: 'f' + Math.random().toString(36).slice(2), ...a.p_foto}; r.data = {...r.data, fotos: [...(r.data.fotos || []), f]}; return {data: f, error: null}; }
    if (fn === 'imovel_fotos_ordenar') { const nova = a.p_ordem.map(id => r.data.fotos.find(f => f.id === id)); r.data = {...r.data, fotos: nova}; return {data: nova, error: null}; }
    if (fn === 'imovel_foto_remover') { const f = r.data.fotos.find(x => x.id === a.p_foto); r.data = {...r.data, fotos: r.data.fotos.filter(x => x.id !== a.p_foto)}; return {data: f, error: null}; }
    return rpcOrig(fn, a);
  };
  window.__fake.storage = {from: b => ({
    upload: async (p, f) => { window.__log.push(['upload', b, p, f.type, f.size]); window.__arquivos[p] = f; return {error: null}; },
    getPublicUrl: p => ({data: {publicUrl: 'https://app.test/__foto/' + p}}),
    download: async () => ({data: null, error: {message: 'nao'}}),
    remove: async ps => { window.__log.push(['remove', b, ps]); return {error: null}; },
    createSignedUrl: async () => ({data: {signedUrl: ''}})})};
}, seed);
const ids = page => page.evaluate(() => { const by = n => list('corretores').find(c => c.nome.startsWith(n))?.id; return {ana: by('Ana'), bruno: by('Bruno')}; });
const toastTxt = page => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
const log = (page, k) => page.evaluate(k => window.__log.filter(x => x[1] === k), k);
const cards = page => page.$$eval('#view .imv-card .imv-cod', e => e.map(x => x.textContent.trim()));
const v = (page, id) => page.$eval('#' + id, e => e.value);
async function abrirComo(usuario, opts = {}) {
  const r = await abrir({usuario, escala: 1, ...opts});
  const I = await ids(r.page); await instala(r.page, SEED(I));
  await r.page.route('https://app.test/__foto/**', route => route.fulfill({body: PNG, contentType: 'image/png'}));
  await r.page.route('https://viacep.com.br/**', route => route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'},
    body: JSON.stringify({cep: '86050-460', logradouro: 'Rua Caracas', bairro: 'Gleba Palhano', localidade: 'Londrina', uf: 'PR'})}));
  await r.page.evaluate(async () => { await Promise.all(['imoveis', 'imoveisInt', 'clientes'].map(loadTable)); render(); });
  return {...r, I};
}

// ---------- MASTER: lista, cadastro completo, alerta de andar/apartamento, fotos e SEO ----------
{
  const {browser, page, erros, I} = await abrirComo(GESTOR);
  const nav = await page.$$eval('#nav a', as => as.map(a => a.textContent.trim()));
  ok(nav.slice(0, 3).join('|') === 'Painel|Clientes|Imóveis', 'menu CRM: Painel, Clientes, Imóveis → ' + nav.slice(0, 3).join(', '));
  await ir(page, 'imoveis');
  ok((await cards(page)).join('|') === 'CA0008|AP0007', 'lista em cards, mais recentes primeiro');
  const txt = await page.$eval('#view', e => e.innerText);
  ok(/R\$ 850\.000/.test(txt) && /R\$ 2\.200\/mês/.test(txt) && /Exclusivo/.test(txt) && /98 m²/.test(txt), 'card com preço, aluguel/mês, exclusividade e área');
  ok(await page.$eval('.imv-card img', e => e.src.endsWith('m1/a.jpg')), 'capa = primeira foto');
  await page.fill('#imv-q', 'ap0007'); await espera(120); ok((await cards(page)).join() === 'AP0007', 'pesquisa por código');
  await page.fill('#imv-q', 'cambe'); await espera(120); ok((await cards(page)).join() === 'CA0008', 'pesquisa por cidade sem acento');
  await page.fill('#imv-q', 'mariana'); await espera(120); ok((await cards(page)).join() === 'AP0007', 'pesquisa pelo nome do proprietário');
  await page.fill('#imv-q', ''); await page.click('[data-act="imv-ffin"][data-v="aluguel"]'); ok((await cards(page)).join() === 'CA0008', 'filtro Aluguel');
  await page.click('[data-act="imv-ffin"][data-v="all"]');

  // novo imóvel
  await page.click('[data-act="imv-novo"]'); await espera(200);
  await page.click('#imv-salvar'); await espera(100);
  ok(/finalidade/.test(await toastTxt(page)), 'finalidade obrigatória');
  await page.click('[data-act="imv-fin"][data-v="venda_aluguel"]');
  ok(!(await page.$eval('#imv-f-venda', e => e.hidden)) && !(await page.$eval('#imv-f-aluguel', e => e.hidden)), 'venda e aluguel: pede os dois valores');
  await page.click('[data-act="imv-fin"][data-v="lancamento"]');
  ok(await page.$eval('#imv-f-aluguel', e => e.hidden) && /a partir de/.test(await page.$eval('#imv-f-venda label', e => e.textContent)), 'lançamento: valor “a partir de”');
  await page.click('[data-act="imv-fin"][data-v="venda"]');
  await page.selectOption('#imv-tipo', 'Apartamento');
  await page.click('#imv-salvar'); await espera(100);
  ok(/CEP/.test(await toastTxt(page)) && await page.$eval('#imv-endereco-cep', e => e.classList.contains('err')), 'endereço obrigatório (CEP)');
  await page.type('#imv-endereco-cep', '86050460'); await page.click('[data-act="imv-cep"]'); await espera(300);
  ok(await v(page, 'imv-endereco-logradouro') === 'Rua Caracas' && await v(page, 'imv-endereco-bairro') === 'Gleba Palhano' && await v(page, 'imv-endereco-uf') === 'PR', 'CEP preenche o endereço');
  await page.click('#imv-salvar'); await espera(100);
  ok(/número do endereço/.test(await toastTxt(page)), 'número do endereço obrigatório');
  await page.fill('#imv-endereco-numero', '350');
  await page.click('#imv-salvar'); await espera(100);
  ok(/valor de venda/.test(await toastTxt(page)), 'valor obrigatório');
  await page.type('#imv-valorVenda', '120000000');
  ok(await v(page, 'imv-valorVenda') === 'R$ 1.200.000,00', 'valor com máscara em reais');
  await page.click('#imv-salvar'); await espera(100);
  ok(/condomínio/.test(await toastTxt(page)), 'condomínio obrigatório');
  await page.check('#imv-isento'); ok(await page.$eval('#imv-condominio', e => e.disabled), '“Não tem condomínio” desliga o campo');
  await page.uncheck('#imv-isento'); await page.type('#imv-condominio', '135000');
  await page.fill('#imv-quartos', '3'); await page.fill('#imv-suites', '2'); await page.fill('#imv-banheiros', '3'); await page.fill('#imv-vagas', '2'); await page.fill('#imv-areaUtil', '142,5');
  await page.check('[data-kc="caracteristicas"][value="Varanda gourmet"]'); await page.check('[data-kc="caracteristicas"][value="Ar-condicionado"]');
  await page.check('[data-kc="condominioItens"][value="Piscina"]'); await page.check('[data-kc="condominioItens"][value="Academia"]'); await page.check('[data-kc="condominioItens"][value="Portaria 24h"]');
  await page.fill('#imv-dif-in', 'Vista para o lago'); await page.press('#imv-dif-in', 'Enter');
  await page.click('[data-act="imv-dif-sug"][data-v="Sol da manhã"]');
  ok((await page.$eval('#imv-dif-box', e => e.innerText)).includes('Vista para o lago') && (await page.$eval('#imv-dif-box .imv-chips', e => e.innerText)).includes('Sol da manhã'), 'diferenciais: digitar e sugestões');
  await page.click('#imv-salvar'); await espera(100);
  ok(/título/.test(await toastTxt(page)), 'título obrigatório');
  await page.click('[data-act="imv-gerar"][data-v="titulo"]'); await espera(100);
  const tit = await v(page, 'imv-titulo');
  ok(tit === 'Apartamento à venda com 3 quartos e 2 suítes em Gleba Palhano, Londrina'.slice(0, 200) || tit.length <= 60, 'título gerado no padrão SEO → ' + tit + ' (' + tit.length + ')');
  ok(tit.length <= 60 && /Apartamento/.test(tit) && /venda/.test(tit) && /Gleba Palhano/.test(tit) && /Londrina/.test(tit), 'título com tipo, negócio, bairro e cidade em até 60 caracteres');
  await page.click('[data-act="imv-gerar"][data-v="descricao"]'); await espera(100);
  const base = await v(page, 'imv-descricao');
  ok(/Gleba Palhano/.test(base) && /varanda gourmet/.test(base) && /piscina/.test(base) && /\n\n/.test(base), 'descrição base com bairro, itens e parágrafos');
  // descrição com andar e apartamento → alerta ao salvar
  await page.fill('#imv-descricao', base + '\n\nUnidade no 12º andar, apto 1203, com vista definitiva. Prédio de 25 andares.');
  await espera(100);
  ok(!(await page.$eval('#imv-unid', e => e.hidden)) && /12º andar/.test(await page.$eval('#imv-unid', e => e.textContent)), 'aviso aparece já enquanto digita');
  await page.click('#imv-salvar'); await espera(200);
  const modal = await page.$eval('#modal-root', e => e.innerText);
  ok(/Número de andar ou apartamento no anúncio/.test(modal) && /12º andar/.test(modal) && /apto 1203/.test(modal) && !/25 andares/.test(modal), 'ao salvar: alerta lista “12º andar” e “apto 1203” (não acusa “25 andares”)');
  ok(!(await log(page, 'imoveis')).some(x => x[0] === 'insert'), 'nada é gravado enquanto houver andar/apartamento');
  await page.click('#imv-corrigir'); await espera(100);
  ok(await page.evaluate(() => document.activeElement.id === 'imv-descricao' && /12/.test(document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd))), '“Corrigir agora” seleciona o trecho na descrição');
  await page.fill('#imv-descricao', base + '\n\nAndar alto, com vista definitiva.');
  // SEO
  await page.click('[data-act="imv-gerar"][data-v="seo"]'); await espera(350);
  const md = await v(page, 'imv-seo-descricao');
  ok(md.length >= 60 && md.length <= 155 && /Gleba Palhano/.test(md), 'meta descrição gerada (até 155) → ' + md.length);
  ok(/^apartamento-venda-3-quartos-gleba-palhano-londrina/.test(await v(page, 'imv-seo-slug')), 'URL amigável gerada');
  ok(/apartamento à venda gleba palhano/.test(await v(page, 'imv-seo-palavras')), 'palavras-chave geradas');
  await page.fill('#imv-seo-url', 'https://imobiliaria.exemplo/imovel/novo'); await espera(400);
  const seo = await page.$eval('#imv-seo-box', e => e.textContent);
  ok(/utm_source=instagram&utm_medium=social&utm_campaign=imovel_novo/.test(seo) && /utm_medium=paid_social/.test(seo) && /\{\{ad\.name\}\}/.test(seo), 'links UTM por canal (GA4) e Meta Ads com parâmetros dinâmicos');
  ok(/Como aparece no Google/.test(seo) && /Meta Ads/.test(seo) && /Nota do anúncio/.test(seo), 'prévia do Google, redes, textos do Meta Ads e nota');
  ok(/Pelo menos 8 fotos \(tem 0\)/.test(seo), 'nota pede fotos');
  // fotos (fila antes de salvar)
  await page.setInputFiles('#imv-foto-file', [TMP + '/sala.png', TMP + '/cozinha.png', TMP + '/fachada.png', TMP + '/planta.pdf']); await espera(1200);
  ok((await page.$$('#imv-fotos-box .imv-foto')).length === 3 && /use foto em JPG, PNG ou WEBP/.test(await toastTxt(page)), '3 fotos na fila; PDF recusado');
  ok(!/Baixa resolução/.test(await page.$eval('#imv-fotos-box', e => e.innerText)), 'foto 1280×720 não é marcada como baixa resolução');
  await page.click('[data-act="imv-foto-capa"][data-i="2"]'); await espera(150);
  ok(/fachada/.test(await page.$eval('.imv-foto img', e => e.alt)), '“Capa” leva a foto para a primeira posição');
  // internas
  await page.selectOption('#imv-prop-sel', 'c1'); await page.click('[data-act="imv-prop-add"]');
  await page.selectOption('#imv-prop-sel', 'c2'); await page.click('[data-act="imv-prop-add"]');
  ok((await page.$eval('#imv-props-box', e => e.innerText)).includes('Mariana Souza Lima') && (await page.$eval('#imv-props-box', e => e.innerText)).includes('Roberto Alves'), 'vincula os proprietários (clientes)');
  await page.fill('#imv-int-unidade', '1203'); await page.fill('#imv-int-andar', '12'); await page.fill('#imv-int-bloco', 'B');
  await page.click('#imv-salvar'); await espera(150);
  ok(/representação/.test(await toastTxt(page)), 'representação obrigatória');
  await page.check('[data-kr="int.exclusividade"][value="sim"]'); await espera(50);
  await page.click('#imv-salvar'); await espera(150);
  ok(/prazo da exclusividade/.test(await toastTxt(page)), 'com exclusividade exige prazo');
  await page.fill('#imv-int-exclusividadeDias', '180'); await page.$eval('#imv-int-exclusividadeDias', e => e.dispatchEvent(new Event('change', {bubbles: true}))); await espera(50);
  ok(await page.$eval('#imv-venc', e => e.textContent) === '13/05/2027', 'mostra o vencimento da exclusividade');
  await page.screenshot({path: OUT + '/imv-form.png', fullPage: true});
  await page.click('#imv-salvar'); await espera(1200);
  const ins = (await log(page, 'imoveis')).find(x => x[0] === 'insert')?.[2] || {};
  ok(ins.finalidade === 'venda' && ins.tipo === 'Apartamento' && ins.valorVenda === 1200000 && ins.condominio === 1350 && ins.areaUtil === 142.5 && ins.quartos === 3 && ins.endereco?.cep === '86050-460', 'grava anúncio com valores numéricos → ' + JSON.stringify({v: ins.valorVenda, c: ins.condominio, a: ins.areaUtil}));
  ok(ins.caracteristicas?.includes('Varanda gourmet') && ins.condominioItens?.length === 3 && ins.diferenciais?.join() === 'Vista para o lago,Sol da manhã', 'grava o que inclui e os diferenciais');
  const pub = JSON.stringify(ins);
  ok(!/1203|"unidade"|"andar"|"bloco"|proprietarios|exclusividade|Mariana/.test(pub), 'NADA interno vai para o anúncio (unidade, andar, proprietário, exclusividade)');
  const int = (await log(page, 'imoveis_interno')).pop()?.[2] || {};
  ok(int.unidade === '1203' && int.andar === '12' && int.exclusividade === 'sim' && int.exclusividadeDias === 180 && int.proprietarios?.join() === 'c1,c2', 'informações internas gravadas à parte');
  const ups = (await page.evaluate(() => window.__log.filter(x => x[0] === 'upload')));
  ok(ups.length === 3 && ups.every(u => u[1] === 'imoveis' && u[3] === 'image/jpeg' && /\.jpg$/.test(u[2])) && /fachada/.test(ups[0][2]), 'fotos otimizadas em JPG e enviadas na ordem (capa primeiro)');
  const novo = await page.evaluate(() => [...window.__im.values()].find(r => r.data.valorVenda === 1200000));
  ok(novo?.data.codigo === 'AP0009' && novo.data.fotos.length === 3, 'código gerado e 3 fotos registradas');
  ok(/Imóvel AP0009 cadastrado com 3 fotos/.test(await toastTxt(page)) && (await cards(page))[0] === 'AP0009', 'volta para a lista com o novo imóvel');

  // editar: fotos na hora, reordenar, remover; finalidade aluguel exige aluguel
  await page.click(`.imv-tit[data-id="${novo.id}"]`); await espera(250);
  ok(await v(page, 'imv-int-unidade') === '1203' && await v(page, 'imv-valorVenda') === 'R$ 1.200.000,00' && await page.$eval('[data-kr="int.exclusividade"][value="sim"]', e => e.checked), 'editar abre com anúncio e internas');
  await page.click('[data-act="imv-foto-mover"][data-i="0"][data-d="1"]'); await espera(250);
  ok((await page.evaluate(() => window.__log.filter(x => x[1] === 'imovel_fotos_ordenar'))).length === 1, 'reordenar foto salva a ordem no servidor');
  await page.click('[data-act="imv-foto-del"][data-i="2"]'); await page.click('#cf-ok'); await espera(250);
  ok((await page.$$('#imv-fotos-box .imv-foto')).length === 2 && (await page.evaluate(() => window.__log.some(x => x[0] === 'remove' && x[1] === 'imoveis'))), 'remover foto apaga o arquivo');
  await page.setInputFiles('#imv-foto-file', [TMP + '/quarto.png']); await espera(800);
  ok((await page.$$('#imv-fotos-box .imv-foto')).length === 3 && /Foto enviada/.test(await toastTxt(page)), 'imóvel existente: foto enviada na hora');
  await page.click('[data-act="imv-fin"][data-v="aluguel"]'); await page.click('#imv-salvar'); await espera(150);
  ok(/valor do aluguel/.test(await toastTxt(page)), 'trocar para aluguel exige o valor do aluguel');
  await page.type('#imv-valorAluguel', '650000'); await page.click('#imv-salvar'); await espera(500);
  const upd = (await log(page, 'imoveis')).filter(x => x[0] === 'update').pop()?.[2] || {};
  ok(upd.finalidade === 'aluguel' && upd.valorAluguel === 6500 && !upd.fotos, 'edição gravada (fotos não vão no update)');

  // ficha do cliente → imóveis dele
  await page.evaluate(() => { location.hash = 'clientes'; }); await espera(250);
  await page.click('[data-act="cli-abrir"][data-id="c1"]'); await espera(200);
  const fc = await page.$eval('#view', e => e.innerText);
  ok(/Imóveis deste cliente/.test(fc) && /AP0007/.test(fc) && /AP0009/.test(fc), 'ficha do cliente lista os imóveis dele (vários)');
  await page.click('[data-act="imv-novo-cli"]'); await espera(300);
  ok(await page.evaluate(() => state.view) === 'imoveis' && /Mariana Souza Lima/.test(await page.$eval('#imv-props-box', e => e.innerText)), '“Cadastrar imóvel deste cliente” já vem com o proprietário');
  await page.click('.cli-topo [data-act="imv-voltar"]'); await espera(100);
  // excluir
  await page.click('[data-act="imv-del"][data-id="m2"]'); await page.click('#cf-ok'); await espera(250);
  ok(!(await cards(page)).includes('CA0008'), 'excluir imóvel');
  await page.screenshot({path: OUT + '/imv-lista.png', fullPage: true});
  ok(!erros.length, 'master: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- CORRETORA: vê o estoque, mas só as próprias informações internas ----------
{
  const {browser, page, erros, I} = await abrirComo(ANA);
  await page.evaluate(id => { const i = window.__im.get('m2'); i.data.corretorId = id; }, I.bruno);
  await ir(page, 'imoveis');
  ok((await cards(page)).length === 2, 'corretor vê todos os anúncios do estoque');
  ok(await page.evaluate(() => S.imoveisInt.has('m1') && !S.imoveisInt.has('m2')), 'só recebe as informações internas dos próprios imóveis');
  await page.click('.imv-tit[data-id="m2"]'); await espera(200);
  const t = await page.$eval('#view', e => e.innerText);
  ok(/só o corretor responsável/.test(t) && !(await page.$('#imv-int-unidade')) && !(await page.$('#imv-salvar')), 'imóvel de outro: só leitura, sem informações internas');
  await page.click('.cli-topo [data-act="imv-voltar"]'); await espera(100);
  await page.click('.imv-tit[data-id="m1"]'); await espera(200);
  ok(await v(page, 'imv-int-unidade') === '1203' && !(await page.$('#imv-corretorId')), 'no próprio imóvel vê as internas; não troca o responsável');
  ok(!erros.length, 'corretor: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- celular ----------
{
  const {browser, page, erros} = await abrirComo(GESTOR, {largura: 390, altura: 844, escala: 2, movel: true});
  await ir(page, 'imoveis');
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: lista sem rolagem horizontal');
  await page.screenshot({path: OUT + '/imv-lista-celular.png'});
  await page.click('.imv-tit[data-id="m1"]'); await espera(300);
  await page.fill('#imv-seo-url', 'https://imobiliaria.exemplo/imovel/ap0007'); await espera(400);
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: formulário sem rolagem horizontal');
  await page.screenshot({path: OUT + '/imv-form-celular.png', fullPage: true});
  ok(!erros.length, 'celular: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- banco sem a migração ----------
{
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  await page.evaluate(async () => { const f = window.__fake.from; window.__fake.from = t => t === 'imoveis' || t === 'imoveis_interno' ? {select: () => ({then: (a, b) => Promise.resolve({data: null, error: {message: 'relation "imoveis" does not exist'}}).then(a, b)})} : f(t); await loadTable('imoveis'); await loadTable('imoveisInt'); render(); });
  ok(!erros.length, 'sem migração: Painel continua funcionando');
  await ir(page, 'imoveis');
  ok(/20261221100000_imoveis\.sql/.test(await page.$eval('#view', v => v.textContent)), 'sem migração: tela avisa qual SQL rodar');
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
