// Troca do tipo de acesso na lista de usuários: confere se o servidor aplicou
import {abrir, ir} from './capturar.mjs';
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) process.exitCode = 1; };
const {browser, page, erros} = await abrir({escala: 1});
let resp = b => ({id: b.id});
await page.route('**/functions/v1/admin-usuarios', r => { const b = JSON.parse(r.request().postData()); r.fulfill({contentType: 'application/json', body: JSON.stringify(resp(b))}); });
const toastTxt = () => page.$$eval('#toasts .toast', t => t.map(x => x.textContent).join(' | '));
const limparToasts = () => page.evaluate(() => { document.querySelector('#toasts').innerHTML = ''; });
await ir(page, 'usuarios'); await page.waitForTimeout(300);
const idx = await page.$$eval('select.role-sel', s => s.findIndex(x => x.value === 'corretor'));
const escolher = async v => { const s = await page.$$('select.role-sel'); await s[idx].selectOption(v); await page.waitForTimeout(500); };
// função antiga (só devolve o id): Diretor não aplicado → avisa
await escolher('diretor');
ok(/função admin-usuarios publicada no Supabase está desatualizada/.test(await toastTxt()) && !/agora tem acesso/.test(await toastTxt()), 'função antiga: avisa que não aplicou (sem mensagem de sucesso)');
// função nova
resp = b => ({id: b.id, perfil: b.dados.perfil, versao: 'x'});
await limparToasts(); await escolher('diretor');
ok(/agora tem acesso de Diretor/.test(await toastTxt()), 'função nova: sucesso');
// servidor gravou outro tipo
resp = b => ({id: b.id, perfil: 'corretor'});
await limparToasts(); await escolher('coordenador');
ok(/gravou o tipo Corretor no lugar de Coordenador/.test(await toastTxt()), 'tipo diferente do pedido: avisa');
ok(!erros.length, 'sem erros ' + JSON.stringify(erros));
await browser.close();
console.log(process.exitCode ? 'HÁ FALHAS' : 'TUDO OK');
