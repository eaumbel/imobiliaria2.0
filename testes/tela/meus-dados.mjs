// Teste de navegador da tela "Meus dados" (Supabase simulado; a função do servidor é emulada com as mesmas regras do SQL)
import {abrir, ir} from './capturar.mjs';
import {GESTOR, ANA} from './dados-ficticios.mjs';
const OUT = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const emula = page => page.evaluate(() => {
  window.__chamadas = []; window.__gravado = {};
  // o simulador passa a 'gravar': releituras de perfis devolvem a linha atualizada (como o Supabase real faria)
  const fromOrig = window.__fake.from;
  window.__fake.from = t => { const q = fromOrig(t); if (t !== 'perfis') return q;
    return {...q, select: cols => ({then: (ok, ko) => q.select(cols).then(r => ({...r, data: r.data.map(x => window.__gravado[x.id] ? {...x, ...window.__gravado[x.id]} : x)})).then(ok, ko)})}; };
  window.__fake.rpc = async (fn, a) => {
    window.__chamadas.push([fn, a]);
    if (window.__semMigracao) return {data: null, error: {code: 'PGRST202', message: 'Could not find the function public.salvar_meus_dados in the schema cache'}};
    const r = S.corretores.get(ME.id);
    if (a.p_email.indexOf('@') < 0) return {data: null, error: {code: '22023', message: 'Confira o e-mail informado.'}};
    if (r.perfil !== 'master' && !a.p_creci.trim()) return {data: null, error: {code: '22023', message: 'Informe o seu CRECI.'}};
    const linha = {nome: a.p_nome, telefone: a.p_telefone, email: a.p_email, creci: a.p_creci, especialidade: a.p_especialidade}; window.__gravado[r.id] = linha;
    return {data: {id: r.id, login: r.login, perfil: r.perfil, ativo: true, participa: r.participa, permissoes: r.permissoes || {}, nome: a.p_nome, telefone: a.p_telefone, email: a.p_email, creci: a.p_creci, especialidade: a.p_especialidade}, error: null};
  };
});
const toast = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).pop() || '');

for (const [nome, quem] of [['master', GESTOR], ['corretor', ANA], ['coordenador', null]]) {
  const {browser, page, erros} = await abrir({usuario: quem || GESTOR, escala: 1});
  if (!quem) await page.evaluate(() => { ME = list('corretores').find(c => c.perfil === 'coordenador'); render(); });
  await emula(page);
  const nav = await page.$$eval('#nav a', as => as.map(a => a.textContent.trim()));
  ok(nav.includes('Meus dados'), `${nome}: menu mostra "Meus dados" (${nav.length} itens)`);
  await page.click('.dock-it[href=\"#meusdados\"]'); await page.waitForTimeout(300);
  ok(await page.$eval('#page-title', e => e.textContent) === 'Meus dados', `${nome}: abre a tela`);
  const me = await page.evaluate(() => ({nome: ME.nome, login: ME.login, perfil: ME.perfil}));
  ok(await page.$eval('#md-nome', e => e.value) === me.nome, `${nome}: formulário vem preenchido com o próprio cadastro (${me.nome})`);
  ok(await page.$$eval('input[disabled]', es => es.map(e => e.value)).then(v => v.includes(me.login)), `${nome}: login aparece só para leitura`);
  if (nome === 'master') await page.screenshot({path: OUT + '/md-master.png', fullPage: true});
  // validação no navegador
  await page.fill('#md-tel', ''); await page.click('#md-save'); await page.waitForTimeout(200);
  ok(await page.$eval('#md-tel', e => e.classList.contains('err')) && (await page.evaluate(() => __chamadas.length)) === 0, `${nome}: telefone vazio barrado antes de enviar`);
  // salvar de verdade
  await page.fill('#md-nome', me.nome + ' Teste'); await page.fill('#md-tel', ''); await page.type('#md-tel', '43988882222');
  ok(await page.$eval('#md-tel', e => e.value) === '(43) 98888-2222', `${nome}: máscara de telefone`);
  await page.fill('#md-email', 'novo.' + me.login + '@exemplo.com'); await page.fill('#md-esp', 'Alto padrão');
  if (nome !== 'master' && !(await page.$eval('#md-creci', e => e.value))) await page.fill('#md-creci', 'F-12345');
  await page.click('#md-save'); await page.waitForTimeout(400);
  const depois = await page.evaluate(() => ({nome: ME.nome, tel: ME.telefone, email: ME.email, esp: ME.especialidade, perfil: ME.perfil, side: document.querySelector('#me-box b').textContent}));
  ok(depois.nome === me.nome + ' Teste' && depois.tel === '(43) 98888-2222' && depois.email === 'novo.' + me.login + '@exemplo.com' && depois.esp === 'Alto padrão', `${nome}: dados salvos e aplicados na sessão`);
  ok(depois.side === me.nome + ' Teste' && depois.perfil === me.perfil, `${nome}: nome atualizado na barra lateral, tipo de acesso igual`);
  ok(/atualizados/.test(await toast(page)), `${nome}: aviso "Seus dados foram atualizados." → ${await toast(page)}`);
  const args = await page.evaluate(() => __chamadas.at(-1));
  ok(args[0] === 'salvar_meus_dados' && !('p_perfil' in args[1]) && !('p_login' in args[1]), `${nome}: chama só salvar_meus_dados com campos pessoais`);
  if (nome === 'corretor') {
    await page.fill('#md-creci', ''); await page.click('#md-save'); await page.waitForTimeout(200);
    ok(await page.$eval('#md-creci', e => e.classList.contains('err')), 'corretor: CRECI obrigatório');
    await page.screenshot({path: OUT + '/md-corretor.png', fullPage: true});
    await page.fill('#md-creci', 'F-12345'); await page.evaluate(() => window.__semMigracao = true); await page.click('#md-save'); await page.waitForTimeout(300);
    ok(/servidor ainda não foi atualizado/.test(await toast(page)), 'corretor: aviso claro se a atualização do banco não foi aplicada');
    await page.click('#view [data-act="me-senha"]'); await page.waitForTimeout(200);
    ok(await page.$('#ms-atual') !== null, 'corretor: botão "Alterar minha senha" abre o formulário de senha');
  }
  ok(!erros.length, `${nome}: sem erros de JavaScript ${erros.length ? JSON.stringify(erros) : ''}`);
  await browser.close();
}
// celular
{
  const {browser, page} = await abrir({usuario: ANA, largura: 390, altura: 844, escala: 2, movel: true});
  await ir(page, 'meusdados'); await page.screenshot({path: OUT + '/md-celular.png', fullPage: true});
  const largo = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!largo, 'celular: sem rolagem horizontal');
  await browser.close();
}
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
