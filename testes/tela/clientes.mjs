// Teste de navegador do menu Clientes (CRM): lista, pesquisa, cadastro PF/PJ, cônjuge, CEP, CNPJ e documentos
// Supabase simulado com as mesmas regras do gatilho clientes_guarda (migração 20261220100000_clientes.sql)
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
import fs from 'fs'; import os from 'os'; import path from 'path';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const espera = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'clientes-'));
fs.copyFileSync('pdf-ficticio/autorizacao-venda.pdf', TMP + '/RG frente e verso.pdf');
fs.copyFileSync('foto-exemplo.png', TMP + '/comprovante-residencia.png');
fs.writeFileSync(TMP + '/virus.exe', 'MZ');

const SEED = ids => [
  {id: 'c1', data: {tipo: 'pf', nome: 'Mariana Souza Lima', cpf: '529.982.247-25', documento: '52998224725', telefone: '(43) 99911-2233', email: 'mariana@exemplo.com', estadoCivil: 'Solteiro(a)',
    endereco: {cidade: 'Londrina', uf: 'PR', bairro: 'Gleba Palhano'}, corretorId: ids.ana, corretorNome: 'Ana Ribeiro', criadoPor: ids.ana, criadoNome: 'Ana Ribeiro', criadoTs: Date.parse('2026-11-02T09:15:00-03:00'), documentos: []}},
  {id: 'c2', data: {tipo: 'pj', razaoSocial: 'Construtora Horizonte Ltda', nomeFantasia: 'Horizonte', cnpj: '11.222.333/0001-81', documento: '11222333000181', telefone: '(43) 3322-1100',
    endereco: {cidade: 'Maringá', uf: 'PR'}, corretorId: ids.bruno, corretorNome: 'Bruno Castro', criadoPor: ids.bruno, criadoNome: 'Bruno Castro', criadoTs: Date.parse('2026-11-05T14:00:00-03:00'),
    documentos: [{id: 'd1', nome: 'cartao-cnpj.pdf', path: 'c2/x-cartao-cnpj.pdf', categoria: 'Cartão CNPJ', tipo: 'application/pdf', tamanho: 52000, porNome: 'Bruno Castro', ts: Date.parse('2026-11-05T14:05:00-03:00')}]}},
];
const instala = (page, seed) => page.evaluate(seed => {
  const db = new Map(seed.map(r => [r.id, r])); window.__db = db; window.__arquivos = {};
  const dig = s => String(s || '').replace(/\D/g, '');
  const ve = r => ME.perfil !== 'corretor' || r.data.corretorId === ME.id || r.data.criadoPor === ME.id;
  const fromOrig = window.__fake.from, rpcOrig = window.__fake.rpc;
  const quando = ts => new Date(ts).toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'}).replace(', ', ' às ');
  // mesmo papel do gatilho clientes_guarda
  const guarda = (id, data, old) => {
    const d = {...data}, pf = d.tipo === 'pf', doc = dig(pf ? d.cpf : d.cnpj);
    if (!(pf ? d.nome : d.razaoSocial)) return {error: {code: '22023', message: pf ? 'Informe o nome completo do cliente.' : 'Informe a razão social.'}};
    if (!d.telefone && !d.email) return {error: {code: '22023', message: 'Informe ao menos um telefone ou e-mail do cliente.'}};
    const dup = doc && [...db.values()].find(x => x.id !== id && x.data.documento === doc);
    if (dup) return {error: {code: '23505', message: `Este ${pf ? 'CPF' : 'CNPJ'} já está cadastrado (em ${quando(dup.data.criadoTs)} por ${dup.data.criadoNome}).`}};
    const cor = ME.perfil !== 'corretor' && d.corretorId ? d.corretorId : old ? old.data.corretorId : ME.id;
    Object.assign(d, {documento: doc, corretorId: cor, corretorNome: list('corretores').find(c => c.id === cor)?.nome || ''},
      old ? {criadoPor: old.data.criadoPor, criadoNome: old.data.criadoNome, criadoTs: old.data.criadoTs, documentos: old.data.documentos || []}
          : {criadoPor: ME.id, criadoNome: ME.nome, criadoTs: Date.now(), documentos: []});
    db.set(id, {id, data: d}); return {data: [{id, data: d}], error: null};
  };
  window.__fake.from = t => t !== 'clientes' ? fromOrig(t) : {
    select: () => ({then: (a, b) => Promise.resolve({data: [...db.values()].filter(ve).map(r => ({id: r.id, data: r.data})), error: null}).then(a, b)}),
    insert: ({id, data}) => { window.__log.push(['insert', 'clientes', data]); return {select: async () => guarda(id, data, null)}; },
    update: ({data}) => ({eq: (_, id) => { window.__log.push(['update', 'clientes', data]); return {select: async () => { const old = db.get(id);
      if (!old || !(ME.perfil !== 'corretor' || old.data.corretorId === ME.id || old.data.criadoPor === ME.id)) return {data: [], error: {code: '42501', message: 'row-level security'}};
      return guarda(id, data, old); }}; }}),
    delete: () => ({eq: async (_, id) => { window.__log.push(['delete', 'clientes', id]); db.delete(id); return {error: null}; }}),
  };
  window.__fake.rpc = async (fn, a) => {
    window.__log.push(['rpc', fn, a]);
    if (fn === 'cliente_documento') { const r = [...db.values()].find(x => x.id !== a.p_ignorar_id && x.data.documento === dig(a.p_doc));
      return {data: r ? {nome: ve(r) ? (r.data.nome || r.data.razaoSocial) : null, criadoTs: r.data.criadoTs, corretorNome: r.data.criadoNome} : null, error: null}; }
    if (fn === 'cliente_documento_registrar') { const r = db.get(a.p_id); if (!window.__arquivos[a.p_doc.path]) return {data: null, error: {code: '22023', message: 'O arquivo não chegou ao servidor.'}};
      const an = {id: 'a' + Math.random().toString(36).slice(2), ...a.p_doc, porId: ME.id, porNome: ME.nome, ts: Date.now()};
      r.data = {...r.data, documentos: [...(r.data.documentos || []), an]}; return {data: an, error: null}; }
    if (fn === 'cliente_documento_remover') { const r = db.get(a.p_id), an = r.data.documentos.find(x => x.id === a.p_doc); r.data = {...r.data, documentos: r.data.documentos.filter(x => x.id !== a.p_doc)}; return {data: an, error: null}; }
    return rpcOrig(fn, a);
  };
  window.__fake.storage = {from: b => ({
    upload: async (p, f) => { window.__log.push(['upload', b, p]); window.__arquivos[p] = f; return {error: null}; },
    download: async p => window.__arquivos[p] ? {data: window.__arquivos[p], error: null} : {data: new Blob(['%PDF-1.4 falso'], {type: 'application/pdf'}), error: null},
    remove: async ps => { window.__log.push(['remove', b, ps]); ps.forEach(p => delete window.__arquivos[p]); return {error: null}; },
    createSignedUrl: async () => ({data: {signedUrl: ''}})})};
}, seed);
const ids = page => page.evaluate(() => { const by = n => list('corretores').find(c => c.nome.startsWith(n))?.id; return {ana: by('Ana'), bruno: by('Bruno')}; });
const toastTxt = page => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
const linhas = page => page.$$eval('#view table.cli-tab tbody tr', trs => trs.map(tr => tr.cells[0].innerText.split('\n')[0].trim()));
const log = (page, k) => page.evaluate(k => window.__log.filter(x => x[0] === k || x[1] === k), k);
async function abrirComo(usuario, opts = {}) {
  const r = await abrir({usuario, escala: 1, ...opts});
  const I = await ids(r.page); await instala(r.page, SEED(I));
  // consultas públicas de CEP e CNPJ (respostas fixas)
  await r.page.route('https://viacep.com.br/**', route => route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'},
    body: JSON.stringify(route.request().url().includes('99999999') ? {erro: true} : {cep: '86050-000', logradouro: 'Avenida Ayrton Senna da Silva', bairro: 'Gleba Fazenda Palhano', localidade: 'Londrina', uf: 'PR'})}));
  await r.page.route('https://brasilapi.com.br/**', route => route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'},
    body: JSON.stringify({cnpj: '11444777000161', razao_social: 'IMOBILIARIA MODELO LTDA', nome_fantasia: 'MODELO IMOVEIS', descricao_situacao_cadastral: 'ATIVA', data_inicio_atividade: '2015-03-10',
      codigo_natureza_juridica: 2062, natureza_juridica: 'Sociedade Empresária Limitada', porte: 'MICRO EMPRESA', cnae_fiscal: 6821801, cnae_fiscal_descricao: 'Corretagem na compra e venda e avaliação de imóveis',
      cnaes_secundarios: [{codigo: 6822600, descricao: 'Gestão e administração da propriedade imobiliária'}], capital_social: 150000, opcao_pelo_simples: true, opcao_pelo_mei: false,
      cep: '86010000', descricao_tipo_de_logradouro: 'RUA', logradouro: 'SERGIPE', numero: '500', complemento: 'SALA 2', bairro: 'CENTRO', municipio: 'LONDRINA', uf: 'PR', ddd_telefone_1: '4333221100', email: 'CONTATO@MODELO.COM',
      qsa: [{nome_socio: 'CARLOS EDUARDO PEREIRA', qualificacao_socio: 'Sócio-Administrador'}]})}));
  await r.page.evaluate(async () => { await loadTable('clientes'); render(); });
  return {...r, I};
}

// ---------- MASTER: lista, pesquisa, cadastro PF com cônjuge e documentos ----------
{
  const {browser, page, erros, I} = await abrirComo(GESTOR);
  const nav = await page.$$eval('#nav a', as => as.map(a => a.textContent.trim()));
  ok(nav[0] === 'Painel' && nav[1] === 'Clientes', 'menu: Clientes logo depois do Painel, no grupo CRM → ' + nav.slice(0, 3).join(', '));
  await ir(page, 'clientes');
  ok((await linhas(page)).join('|') === 'Construtora Horizonte Ltda|Mariana Souza Lima', 'lista em ordem alfabética com PF e PJ');
  const txt = await page.$eval('#view', v => v.innerText);
  ok(/529\.982\.247-25/.test(txt) && /11\.222\.333\/0001-81/.test(txt) && /Londrina \/ PR/.test(txt), 'mostra CPF/CNPJ formatados e cidade');
  await page.fill('#cli-q', 'horizonte'); await espera(150);
  ok((await linhas(page)).join('|') === 'Construtora Horizonte Ltda', 'pesquisa por nome fantasia');
  await page.fill('#cli-q', '52998'); await espera(150);
  ok((await linhas(page)).join('|') === 'Mariana Souza Lima', 'pesquisa por números do CPF');
  await page.fill('#cli-q', '99911'); await espera(150);
  ok((await linhas(page)).join('|') === 'Mariana Souza Lima', 'pesquisa por telefone');
  await page.fill('#cli-q', 'gleba palhano'); await espera(150);
  ok((await linhas(page)).join('|') === 'Mariana Souza Lima', 'pesquisa por bairro, sem diferenciar acento/maiúscula');
  ok(await page.evaluate(() => document.activeElement.id === 'cli-q'), 'pesquisa: o cursor continua no campo enquanto digita');
  await page.fill('#cli-q', ''); await page.click('[data-act="cli-tipo"][data-v="pj"]');
  ok((await linhas(page)).join('|') === 'Construtora Horizonte Ltda', 'filtro Pessoa jurídica');
  await page.click('[data-act="cli-tipo"][data-v="all"]');
  await page.selectOption('#cli-cor', I.ana);
  ok((await linhas(page)).join('|') === 'Mariana Souza Lima', 'filtro por corretor responsável');
  await page.selectOption('#cli-cor', 'all');

  // novo cliente PF
  await page.click('[data-act="cli-novo"]'); await espera(200);
  ok(await page.$('#cli-nome') && await page.$('#cli-cpf') && !(await page.$('#cli-cnpj')), 'Novo cliente abre como pessoa física');
  ok(await page.$eval('#cli-conjuge', e => e.hidden), 'cônjuge escondido enquanto não é casado');
  await page.click('#cli-salvar'); await espera(150);
  ok(/nome completo/.test(await toastTxt(page)) && await page.$eval('#cli-nome', e => e.classList.contains('err')), 'nome obrigatório');
  await page.fill('#cli-nome', 'Rafael Augusto Teixeira');
  await page.type('#cli-cpf', '12345678900'); await page.$eval('#cli-cpf', e => e.dispatchEvent(new Event('change', {bubbles: true}))); await espera(150);
  ok(await page.$eval('#cli-cpf', e => e.value) === '123.456.789-00', 'CPF recebe máscara enquanto digita');
  ok(/CPF inválido/.test(await toastTxt(page)), 'CPF inválido avisado ao sair do campo');
  await page.fill('#cli-cpf', ''); await page.type('#cli-cpf', '52998224725'); await page.$eval('#cli-cpf', e => e.dispatchEvent(new Event('change', {bubbles: true}))); await espera(250);
  const dup = await page.$eval('#cli-dup', e => e.hidden ? '' : e.textContent);
  ok(/O CPF 529\.982\.247-25 já foi cadastrado em 02\/11\/2026 às 09:15 por Ana Ribeiro \(cliente Mariana Souza Lima\)/.test(dup), 'CPF repetido: aviso com data, hora, quem cadastrou e o cliente → ' + dup.slice(0, 120));
  await page.fill('#cli-cpf', ''); await page.type('#cli-cpf', '11144477735'); await espera(100);
  ok(await page.$eval('#cli-dup', e => e.hidden), 'aviso de repetido some ao corrigir');
  await page.selectOption('#cli-estadoCivil', 'Casado(a)'); await espera(100);
  ok(!(await page.$eval('#cli-conjuge', e => e.hidden)) && !(await page.$eval('#cli-regime-f', e => e.hidden)), 'casado: aparecem cônjuge e regime de bens');
  await page.selectOption('#cli-regimeBens', 'Comunhão parcial de bens');
  await page.fill('#cli-conjuge-nome', 'Juliana Teixeira'); await page.type('#cli-conjuge-cpf', '39053344705');
  await page.type('#cli-conjuge-renda', '450000');
  ok(await page.$eval('#cli-conjuge-renda', e => e.value) === 'R$ 4.500,00', 'valores em reais com máscara');
  await page.type('#cli-telefone', '43988776655');
  ok(await page.$eval('#cli-telefone', e => e.value) === '(43) 98877-6655', 'telefone com máscara');
  await page.fill('#cli-email', 'rafael@exemplo.com');
  await page.type('#cli-endereco-cep', '86050000'); await page.click('[data-act="cli-cep"]'); await espera(300);
  ok(await page.$eval('#cli-endereco-logradouro', e => e.value) === 'Avenida Ayrton Senna da Silva' && await page.$eval('#cli-endereco-cidade', e => e.value) === 'Londrina' && await page.$eval('#cli-endereco-uf', e => e.value) === 'PR', 'CEP preenche rua, bairro, cidade e UF');
  ok(await page.evaluate(() => document.activeElement.id === 'cli-endereco-numero'), 'depois do CEP o cursor vai para o número');
  await page.fill('#cli-endereco-numero', '1200');
  await page.selectOption('#cli-fin-ocupacao', 'Assalariado (CLT)'); await page.type('#cli-fin-renda', '1200000'); await page.selectOption('#cli-fin-fgts', 'sim');
  await page.selectOption('#cli-fin-pagamento', 'Financiamento bancário');
  // dados novos chegando pelo tempo real não apagam o que foi digitado
  await page.evaluate(() => { scheduleReload('clientes'); }); await espera(400);
  await page.evaluate(() => render()); await espera(100);
  ok(await page.$eval('#cli-nome', e => e.value) === 'Rafael Augusto Teixeira' && await page.$eval('#cli-conjuge-nome', e => e.value) === 'Juliana Teixeira' && await page.$eval('#cli-fin-renda', e => e.value) === 'R$ 12.000,00',
    'redesenho da tela mantém o que foi digitado');
  // documentos antes de salvar ficam na fila
  await page.selectOption('#cli-doc-cat', 'RG ou CNH');
  await page.setInputFiles('#cli-doc-file', [TMP + '/RG frente e verso.pdf', TMP + '/virus.exe']); await espera(200);
  await page.selectOption('#cli-doc-cat', 'Comprovante de residência');
  await page.setInputFiles('#cli-doc-file', [TMP + '/comprovante-residencia.png']); await espera(200);
  let docs = await page.$eval('#cli-docs', e => e.innerText);
  ok(/RG frente e verso\.pdf/.test(docs) && /será enviado ao salvar/.test(docs) && /Comprovante de residência/.test(docs) && !/virus/.test(docs), 'documentos na fila com tipo; .exe recusado');
  ok(/tipo de arquivo não aceito/.test(await toastTxt(page)), 'aviso do arquivo recusado');
  ok(!/Ainda não anexados:.*RG ou CNH/.test(await page.$eval('#cli-docs-box', e => e.innerText)), 'lista do que falta anexar se atualiza');
  await page.screenshot({path: OUT + '/cli-form-pf.png', fullPage: true});
  await page.click('#cli-salvar'); await espera(600);
  const ins = (await log(page, 'insert')).find(x => x[1] === 'clientes');
  const d = ins && ins[2];
  ok(d && d.tipo === 'pf' && d.nome === 'Rafael Augusto Teixeira' && d.cpf === '111.444.777-35' && d.conjuge?.nome === 'Juliana Teixeira' && d.regimeBens === 'Comunhão parcial de bens'
    && d.endereco?.cidade === 'Londrina' && d.fin?.renda === 'R$ 12.000,00' && d.fin?.fgts === 'sim' && !('documentos' in d), 'grava PF com cônjuge, endereço e situação financeira → ' + JSON.stringify(d || {}).slice(0, 160));
  ok(!('origem' in d) && !('telefone2' in d), 'campos vazios não são gravados');
  const ups = await log(page, 'upload');
  ok(ups.length === 2 && ups.every(u => u[1] === 'clientes' && /^[a-z0-9]+\//.test(u[2])), 'depois de salvar envia os 2 documentos para o armazenamento "clientes"');
  const novo = await page.evaluate(() => [...window.__db.values()].find(r => r.data.nome === 'Rafael Augusto Teixeira'));
  ok(novo && novo.data.documentos.length === 2 && novo.data.documentos.map(x => x.categoria).join('|') === 'RG ou CNH|Comprovante de residência', 'documentos registrados com a categoria');
  ok(/Cliente cadastrado com 2 documentos/.test(await toastTxt(page)) && (await linhas(page)).includes('Rafael Augusto Teixeira'), 'volta para a lista com o novo cliente');

  // editar: troca estado civil → cônjuge sai; documentos: visualizar e remover
  await page.click(`[data-act="cli-abrir"][data-id="${novo.id}"]`); await espera(200);
  ok(await page.$eval('#cli-nome', e => e.value) === 'Rafael Augusto Teixeira' && await page.$eval('#cli-conjuge-cpf', e => e.value) === '390.533.447-05', 'editar abre com os dados');
  ok(/cadastrado em .* por Ricardo/.test(await page.$eval('.cli-tit', e => e.innerText)), 'mostra quando e quem cadastrou');
  docs = await page.$eval('#cli-docs', e => e.innerText);
  ok(/RG ou CNH/.test(docs) && /Visualizar/.test(docs), 'documentos enviados aparecem com Visualizar');
  await page.click('[data-act="cli-doc-ver"]'); await espera(500);
  ok(!!(await page.$('#anx-ver')), 'visualizador abre o documento');
  await page.keyboard.press('Escape'); await espera(100);
  await page.click('[data-act="cli-doc-del"]'); await page.click('#cf-ok'); await espera(300);
  ok((await log(page, 'remove')).some(x => x[1] === 'clientes') && (await page.$eval('#cli-docs', e => e.innerText)).match(/Visualizar/g)?.length === 1, 'remover documento apaga o arquivo');
  await page.setInputFiles('#cli-doc-file', [TMP + '/comprovante-residencia.png']); await espera(300);
  ok((await page.$eval('#cli-docs', e => e.innerText)).match(/Visualizar/g)?.length === 2 && /Documento anexado/.test(await toastTxt(page)), 'cliente existente: anexa na hora');
  await page.selectOption('#cli-estadoCivil', 'Divorciado(a)'); await espera(100);
  ok(await page.$eval('#cli-conjuge', e => e.hidden), 'divorciado: cônjuge some');
  await page.click('#cli-salvar'); await espera(400);
  const upd = (await log(page, 'update')).pop();
  ok(upd && !upd[2].conjuge && !upd[2].regimeBens && upd[2].estadoCivil === 'Divorciado(a)', 'ao deixar de ser casado, dados do cônjuge não são gravados');
  ok(await page.evaluate(id => window.__db.get(id).data.documentos.length, novo.id) === 2, 'editar o cadastro não mexe nos documentos');

  // sair sem salvar pede confirmação
  await page.click(`[data-act="cli-abrir"][data-id="c1"]`); await espera(150);
  await page.fill('#cli-profissao', 'Arquiteta'); await page.click('.cli-topo [data-act="cli-voltar"]'); await espera(100);
  ok(/Sair sem salvar/.test(await page.$eval('#modal-root', e => e.innerText)), 'voltar com alteração pede confirmação');
  await page.click('#cf-ok'); await espera(150);
  ok(!!(await page.$('table.cli-tab')), 'confirmando, volta à lista');

  // PJ com consulta de CNPJ
  await page.click('[data-act="cli-novo"]'); await espera(150);
  await page.type('#cli-telefone', '43999990000');
  await page.click('[data-act="cli-form-tipo"][data-v="pj"]'); await espera(150);
  ok(await page.$('#cli-cnpj') && await page.$('#cli-representante-nome') && !(await page.$('#cli-cpf')), 'Pessoa jurídica: formulário do cartão CNPJ e representante');
  ok(await page.$eval('#cli-telefone', e => e.value) === '(43) 99999-0000', 'trocar PF→PJ mantém o que já foi digitado');
  await page.type('#cli-cnpj', '11444777000161'); await page.click('[data-act="cli-cnpj"]'); await espera(400);
  const v = id => page.$eval('#' + id, e => e.value);
  ok(await v('cli-razaoSocial') === 'IMOBILIARIA MODELO LTDA' && await v('cli-nomeFantasia') === 'MODELO IMOVEIS' && await v('cli-situacao') === 'Ativa' && await v('cli-porte') === 'ME'
    && await v('cli-abertura') === '2015-03-10' && /^6821801 - Corretagem/.test(await v('cli-cnae')) && await v('cli-capital') === 'R$ 150.000,00' && await v('cli-regime') === 'Simples Nacional',
    'Consultar CNPJ preenche os dados do cartão CNPJ');
  ok(await v('cli-endereco-cidade') === 'Londrina' && await v('cli-endereco-logradouro') === 'Rua Sergipe' && await v('cli-endereco-numero') === '500', 'Consultar CNPJ preenche o endereço');
  ok(await v('cli-representante-nome') === 'Carlos Eduardo Pereira' && /Sócio-administrador/i.test(await v('cli-representante-cargo')), 'sugere o sócio-administrador como representante');
  ok(await v('cli-telefone') === '(43) 99999-0000', 'não troca o telefone já digitado');
  ok((await page.$$eval('#cli-doc-cat option', o => o.map(x => x.textContent))).includes('Cartão CNPJ'), 'documentos de PJ: Cartão CNPJ, contrato social…');
  await page.type('#cli-representante-cpf', '52998224725');
  await page.screenshot({path: OUT + '/cli-form-pj.png', fullPage: true});
  await page.click('#cli-salvar'); await espera(400);
  const pj = (await log(page, 'insert')).filter(x => x[1] === 'clientes').pop()[2];
  ok(pj.tipo === 'pj' && pj.razaoSocial === 'IMOBILIARIA MODELO LTDA' && pj.cnpj === '11.444.777/0001-61' && pj.representante?.cpf === '529.982.247-25' && !pj.nome && !pj.cpf, 'grava PJ com cartão CNPJ e representante');
  // CNPJ repetido
  await page.click('[data-act="cli-novo"]'); await espera(150); await page.click('[data-act="cli-form-tipo"][data-v="pj"]'); await espera(100);
  await page.fill('#cli-razaoSocial', 'Outra Empresa'); await page.fill('#cli-email', 'x@y.com'); await page.type('#cli-cnpj', '11222333000181');
  await page.click('#cli-salvar'); await espera(300);
  ok(/O CNPJ 11\.222\.333\/0001-81 já foi cadastrado em 05\/11\/2026 às 14:00 por Bruno Castro/.test(await page.$eval('#cli-dup', e => e.textContent)), 'CNPJ repetido barrado antes de gravar');
  // banco barra mesmo se a consulta falhar (cadastro simultâneo)
  await page.evaluate(() => { const r = window.__fake.rpc; window.__fake.rpc = async (f, a) => f === 'cliente_documento' ? {data: null, error: null} : r(f, a); });
  await page.click('#cli-salvar'); await espera(300);
  ok(/Este CNPJ já está cadastrado \(em 05\/11\/2026 às 14:00 por Bruno Castro\)/.test(await page.$eval('#cli-dup', e => e.textContent)), 'recusa do banco aparece no aviso');
  await page.click('.cli-topo [data-act="cli-voltar"]'); await page.click('#cf-ok'); await espera(100);
  // excluir
  await page.click('[data-act="cli-del"][data-id="c2"]'); await page.click('#cf-ok'); await espera(300);
  ok(!(await linhas(page)).includes('Construtora Horizonte Ltda') && (await log(page, 'remove')).some(x => x[2].includes('c2/x-cartao-cnpj.pdf')), 'excluir apaga o cliente e os documentos');
  await page.screenshot({path: OUT + '/cli-lista.png', fullPage: true});
  ok(!erros.length, 'master: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- CORRETOR: só a própria carteira ----------
{
  const {browser, page, erros} = await abrirComo(ANA);
  await ir(page, 'clientes');
  ok((await linhas(page)).join('|') === 'Mariana Souza Lima', 'corretor vê só os próprios clientes');
  ok(!(await page.$('#cli-cor')) && /Seus clientes/.test(await page.$eval('#view', v => v.innerText)), 'corretor não tem filtro por corretor');
  await page.click('[data-act="cli-novo"]'); await espera(150);
  ok(!(await page.$('#cli-corretorId')) && /Ana Ribeiro/.test(await page.$eval('.cli-fixo', e => e.textContent)), 'corretor é o responsável (sem escolher outro)');
  await page.fill('#cli-nome', 'Cliente da Ana'); await page.type('#cli-telefone', '43911112222'); await page.click('#cli-salvar'); await espera(300);
  const novo = await page.evaluate(() => [...window.__db.values()].find(r => r.data.nome === 'Cliente da Ana'));
  ok(novo && novo.data.corretorId === (await page.evaluate(() => ME.id)), 'cadastro do corretor fica na carteira dele');
  ok(!erros.length, 'corretor: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- permissão desligada ----------
{
  const {browser, page} = await abrir({usuario: ANA, escala: 1});
  await page.evaluate(() => { ME = {...ME, permissoes: {...(ME.permissoes || {}), clientes: false}}; S.corretores.set(ME.id, ME); render(); });
  ok(!(await page.$$eval('#nav a', as => as.map(a => a.getAttribute('href')))).includes('#clientes'), 'sem a permissão "Clientes" o menu some');
  await browser.close();
}
// ---------- celular ----------
{
  const {browser, page, erros} = await abrirComo(GESTOR, {largura: 390, altura: 844, escala: 2, movel: true});
  await ir(page, 'clientes');
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: lista sem rolagem horizontal');
  await page.screenshot({path: OUT + '/cli-lista-celular.png'});
  await page.click('[data-act="cli-novo"]'); await espera(200); await page.selectOption('#cli-estadoCivil', 'Casado(a)');
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: formulário PF sem rolagem horizontal');
  await page.screenshot({path: OUT + '/cli-form-celular.png', fullPage: true});
  await page.click('[data-act="cli-form-tipo"][data-v="pj"]'); await espera(150);
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'celular: formulário PJ sem rolagem horizontal');
  ok(!erros.length, 'celular: sem erros de JavaScript ' + (erros.length ? JSON.stringify(erros) : ''));
  await browser.close();
}
// ---------- banco sem a migração ----------
{
  const {browser, page, erros} = await abrir({usuario: GESTOR, escala: 1});
  await page.evaluate(async () => { const f = window.__fake.from; window.__fake.from = t => t === 'clientes' ? {select: () => ({then: (a, b) => Promise.resolve({data: null, error: {message: 'relation "clientes" does not exist'}}).then(a, b)})} : f(t); await loadTable('clientes'); render(); });
  ok(!erros.length, 'sem migração: Painel continua funcionando');
  await ir(page, 'clientes');
  ok(/20261220100000_clientes\.sql/.test(await page.$eval('#view', v => v.textContent)), 'sem migração: tela avisa qual SQL rodar');
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
