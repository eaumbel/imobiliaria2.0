// Dados 100% fictícios para as capturas do vídeo (nenhum dado real).
// Imobiliária fictícia: "Imobiliária 2.0". Mês de referência: novembro/2026.
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const GESTOR = id(1);
const C = {ana: id(2), bruno: id(3), camila: id(4), diego: id(5), elaine: id(6), fabio: id(7)};
const perfil = (pid, login, nome, perfil, extra = {}) => ({id: pid, login, nome, email: `${login}@imobiliaria20.exemplo`, telefone: '(43) 90000-0000', creci: '', especialidade: '', perfil, participa: perfil !== 'master', ativo: true, permissoes: {}, ...extra});
export const perfis = [
  perfil(GESTOR, 'ricardo', 'Ricardo Almeida', 'master', {creci: '00001-F'}),
  perfil(C.ana, 'ana', 'Ana Ribeiro', 'corretor', {creci: '10234-F', especialidade: 'Alto padrão'}),
  perfil(C.bruno, 'bruno', 'Bruno Castro', 'corretor', {creci: '11876-F', especialidade: 'Lançamentos'}),
  perfil(C.camila, 'camila', 'Camila Duarte', 'coordenador', {creci: '09981-F', especialidade: 'Residencial'}),
  perfil(C.diego, 'diego', 'Diego Ferraz', 'corretor', {creci: '12450-F', especialidade: 'Comercial'}),
  perfil(C.elaine, 'elaine', 'Elaine Gomes', 'corretor', {creci: '12777-F', especialidade: 'Locação'}),
  perfil(C.fabio, 'fabio', 'Fábio Moura', 'corretor', {creci: '13002-F', especialidade: 'Terrenos'})
];
const nomes = Object.fromEntries(perfis.map(p => [p.id, p.nome]));
const row = (rid, data) => ({id: rid, data});

export const metas = [row('2026-11', {mes: '2026-11', equipe: 4500000, individuais: Object.fromEntries(Object.values(C).map(c => [c, 750000]))}),
  row('2026-10', {mes: '2026-10', equipe: 4200000, individuais: Object.fromEntries(Object.values(C).map(c => [c, 700000]))})];

const venda = (n, data, vendedor, valor, cliente, ref, imovel, tipo = 'Financiamento', ang = '') => row(`v${n}`, {
  referencia: ref, data, cliente, imovel, valor, tipoVenda: tipo, permutaDesc: '', permutaValor: 0, permutaComPct: 0, tornaValor: 0,
  entrada: Math.round(valor * 0.2), sinal: Math.round(valor * 0.05), vendedorId: vendedor, angariadorId: ang || vendedor,
  comVendaPct: 4, comAngPct: 2, comVendaValor: Math.round(valor * 0.04), comAngValor: Math.round(valor * 0.02), obs: '', visitaId: '', criadoPor: GESTOR});
export const vendas = [
  venda(1, '2026-11-03', C.ana, 980000, 'Marcos Vieira', 'AP-1502', 'Apto 3 suítes · Gleba Palhano'),
  venda(2, '2026-11-12', C.ana, 640000, 'Luciana Prado', 'CA-0310', 'Casa 3 dorm. · Jardim Bandeirantes', 'Investimento próprio'),
  venda(3, '2026-11-07', C.bruno, 1250000, 'Rafael e Paula Souza', 'LA-2201', 'Lançamento Vista Lago · cobertura'),
  venda(4, '2026-11-05', C.camila, 520000, 'Joana Martins', 'AP-0807', 'Apto 2 dorm. · Centro'),
  venda(5, '2026-11-13', C.camila, 410000, 'Thiago Lopes', 'AP-0412', 'Apto 2 dorm. · Aurora', 'Permuta'),
  venda(6, '2026-11-10', C.diego, 860000, 'Grupo Norte Ltda.', 'SA-0105', 'Sala comercial · Av. Central'),
  venda(7, '2026-11-11', C.elaine, 350000, 'Patrícia Nunes', 'AP-0203', 'Apto 1 dorm. · Universidade'),
  venda(8, '2026-11-14', C.fabio, 290000, 'Sérgio Batista', 'TE-0044', 'Terreno 300 m² · Cambé'),
  venda(9, '2026-10-21', C.bruno, 780000, 'Helena Costa', 'AP-1101', 'Apto 3 dorm. · Gleba Palhano'),
  venda(10, '2026-10-09', C.ana, 1100000, 'Eduardo Ramos', 'CA-0901', 'Casa em condomínio · Alphaville')
];

const sts = ['Agendada', 'Realizada', 'Proposta enviada', 'Negócio fechado', 'Realizada', 'Cliente não veio', 'Realizada', 'Proposta enviada'];
const clientes = ['Marcos Vieira', 'Luciana Prado', 'Rafael Souza', 'Joana Martins', 'Thiago Lopes', 'Fernanda Alves', 'Carlos Pereira', 'Juliana Rocha', 'Pedro Henrique', 'Bianca Lima', 'Gustavo Mendes', 'Renata Dias'];
const tipos = ['Venda', 'Venda', 'Captação', 'Venda', 'Avaliação', 'Locação', 'Venda', 'Retorno'];
export const visitas = [];
let k = 0;
for (let d = 3; d <= 14; d++) Object.values(C).forEach((c, i) => {
  if ((d + i) % 3 === 0) return;
  const dia = `2026-11-${String(d).padStart(2, '0')}`;
  visitas.push(row(`vi${++k}`, {data: dia, hora: ['09:00', '10:30', '14:00', '16:30'][(d + i) % 4], tipo: tipos[k % tipos.length], cliente: clientes[k % clientes.length], telefone: '', corretorId: c, status: d >= 14 ? 'Agendada' : sts[k % sts.length], imovel: 'Imóvel ' + (100 + k), valor: 0, obs: ''}));
});
// Assiduidade: dias úteis de novembro até o dia 13, ordem de chegada = roleta
export const ponto = [];
for (let d = 3; d <= 14; d++) {
  const dia = `2026-11-${String(d).padStart(2, '0')}`, dow = new Date(2026, 10, d).getDay();
  if (dow === 0 || dow === 6) continue;
  Object.values(C).forEach((c, i) => {
    const falta = (d * 7 + i) % 17 === 0;
    ponto.push(row(`${dia}_${c}`, {data: dia, corretorId: c, hora: falta ? '' : `08:${String(5 + ((d + i * 7) % 50)).padStart(2, '0')}`, roleta: falta ? '' : ((d + i) % 6) + 1, status: falta ? 'nao' : 'veio'}));
  });
}
export const agenda = [
  row('ag0a', {titulo: 'Visita · Bianca Lima', data: '2026-11-14', inicio: '09:00', fim: '10:00', local: 'Apto 2 dorm. · Centro', corretorId: C.camila, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Bianca Lima'}),
  row('ag0b', {titulo: 'Captação · Casa no Aurora', data: '2026-11-14', inicio: '11:00', fim: '12:00', local: 'Rua das Palmeiras, 120', corretorId: C.fabio, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Roberto Lima'}),
  row('ag0c', {titulo: 'Assinatura · Carlos Pereira', data: '2026-11-14', inicio: '15:00', fim: '16:00', local: 'Imobiliária 2.0', corretorId: C.diego, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Carlos Pereira'}),
  row('ag0d', {titulo: 'Visita · Gustavo Mendes', data: '2026-11-14', inicio: '17:30', fim: '18:30', local: 'Sala comercial · Av. Central', corretorId: C.bruno, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Gustavo Mendes'}),
  row('ag1', {titulo: 'Visita · Fernanda Alves', data: '2026-11-16', inicio: '10:00', fim: '11:00', local: 'Apto 3 suítes · Gleba Palhano', corretorId: C.ana, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Fernanda Alves'}),
  row('ag2', {titulo: 'Assinatura · Rafael e Paula Souza', data: '2026-11-16', inicio: '15:00', fim: '16:00', local: 'Imobiliária 2.0', corretorId: C.bruno, lembrete: '60', obs: '', tipo: 'visita', cliente: 'Rafael Souza'}),
  row('ag3', {titulo: 'Reunião de equipe', data: '2026-11-17', inicio: '08:30', fim: '09:30', local: 'Sala de reuniões', corretorId: '', lembrete: '30', obs: '', tipo: 'reuniao'})
];
const ts = s => new Date(s + '-03:00').getTime();
export const contratos = [
  row('ct1', {modelo: 'autorizacao-venda', modeloNome: 'Autorização de Venda', cliente: 'Marcos Vieira', cpf: '000.000.000-00', imovel: 'Apto 3 suítes · Gleba Palhano', corretorId: C.ana, corretorNome: 'Ana Ribeiro', assinadoLocal: '2026-11-14T16:42:10', assinadoTs: ts('2026-11-14T16:42:10'), arquivo: 'x/ct1.pdf', dossie: 'x/ct1-dossie.pdf', ip: '200.0.0.10'}),
  row('ct2', {modelo: 'autorizacao-venda', modeloNome: 'Autorização de Venda', cliente: 'Helena Costa', cpf: '000.000.000-00', imovel: 'Casa 3 dorm. · Jardim Bandeirantes', corretorId: C.bruno, corretorNome: 'Bruno Castro', assinadoLocal: '2026-11-13T10:05:44', assinadoTs: ts('2026-11-13T10:05:44'), arquivo: 'x/ct2.pdf', dossie: 'x/ct2-dossie.pdf', ip: '200.0.0.11'}),
  row('ct3', {modelo: 'autorizacao-venda', modeloNome: 'Autorização de Venda', cliente: 'Grupo Norte Ltda.', cpf: '00.000.000/0001-00', imovel: 'Sala comercial · Av. Central', corretorId: C.diego, corretorNome: 'Diego Ferraz', assinadoLocal: '2026-11-10T14:20:31', assinadoTs: ts('2026-11-10T14:20:31'), arquivo: 'x/ct3.pdf', dossie: 'x/ct3-dossie.pdf', ip: '200.0.0.12'})
];
const prop = (pid, status, proponente, imovel, valor, cor, criado, extra = {}) => ({id: pid, status, token: status === 'aguardando_aceite' || status === 'contraproposta' ? 'f'.repeat(64) : null,
  token_expira: status === 'aguardando_aceite' || status === 'contraproposta' ? '2026-11-20T23:59:59-03:00' : null,
  data: {modelo: 'proposta-compra', proponente, imovel, valor, corretorId: cor, corretorNome: nomes[cor], criadoTs: ts(criado), campos: {nome: proponente, imovel, valor_total: valor}, ...extra}});
export const propostas = [
  prop('pp1', 'concluido', 'Rafael e Paula Souza', 'Lançamento Vista Lago · cobertura', 'R$ 1.250.000,00', C.bruno, '2026-11-06T11:00:00'),
  prop('pp2', 'contraproposta', 'Fernanda Alves', 'Apto 3 suítes · Gleba Palhano', 'R$ 910.000,00', C.ana, '2026-11-13T09:30:00'),
  prop('pp3', 'aguardando_aceite', 'Carlos Pereira', 'Casa em condomínio · Alphaville', 'R$ 1.080.000,00', C.diego, '2026-11-14T15:10:00'),
  prop('pp4', 'aguardando_assinaturas', 'Bianca Lima', 'Apto 2 dorm. · Centro', 'R$ 495.000,00', C.camila, '2026-11-15T08:40:00')
];
export const tabelas = {perfis, metas, vendas, visitas, ponto, agenda, contratos, propostas,
  conhecimento: [], treinamentos: [], config: [], diario: []};

// Diário de bordo fictício da Ana (com análise de IA de exemplo)
export const ANA = C.ana;
tabelas.diario.push(row(`2026-11-14_${C.ana}`, {data: '2026-11-14', corretorId: C.ana,
  texto: 'Atendi 6 leads da roleta, fiz 14 ligações e 2 visitas. Mostrei o apartamento 3 suítes na Gleba Palhano para a Fernanda; ela gostou e pediu proposta. Fechei a venda da casa no Jardim Bandeirantes para a Luciana por 640 mil. Amanhã envio a proposta da Fernanda e ligo para os 3 leads que não atenderam.',
  analise: {escala: 100, nota: 86, confianca: 'alta', nota_motivo: 'Dia produtivo, com venda fechada e próximos passos claros.',
    diagnostico: {o_que_aconteceu: 'Venda de R$ 640 mil concluída e uma nova proposta encaminhada a partir de visita qualificada.',
      produtividade: 'Alta: 6 leads atendidos, 14 ligações, 2 visitas e 1 venda.',
      principal_avanco: 'Fechamento da casa no Jardim Bandeirantes, com cliente satisfeita.',
      principal_problema: 'Três leads da roleta ficaram sem retorno no mesmo dia.',
      atencao_amanha: 'Enviar a proposta da Fernanda antes das 10h, enquanto o interesse está alto.'},
    pontos_fortes: [
      {titulo: 'Fechamento consistente', evidencia: 'Venda de R$ 640 mil concluída.', impacto: 'Coloca a meta individual em 216%.', como_repetir: 'Manter a visita guiada com comparativo de imóveis.'},
      {titulo: 'Visita bem qualificada', evidencia: 'A cliente pediu proposta na própria visita.', impacto: 'Encurta o ciclo de venda.', como_repetir: 'Levantar orçamento e prazos antes de agendar.'}],
    pontos_fracos: [
      {titulo: 'Retorno de leads', evidencia: '3 leads da roleta sem resposta.', impacto: 'Risco de perder o lead para a concorrência.', como_corrigir: 'Responder em até 5 minutos e reagendar por mensagem.'}],
    plano_acao: [
      {prioridade: 'alta', prazo: '2026-11-15', acao: 'Enviar a proposta da Fernanda pelo sistema', meta: 'Proposta enviada até 10h', conclusao: 'Link de aceite enviado por WhatsApp.'},
      {prioridade: 'media', prazo: '2026-11-15', acao: 'Ligar para os 3 leads sem retorno', meta: '3 contatos feitos', conclusao: 'Agendar ao menos 1 visita.'}],
    desafio: 'Agendar 2 visitas novas até o meio-dia.', pergunta_reflexao: 'O que fez a Fernanda pedir proposta na primeira visita, e como repetir isso?',
    fatos: ['6 leads atendidos', '14 ligações', '2 visitas', '1 venda de R$ 640 mil'], interpretacoes: [], lacunas: [], oportunidades_perdidas: [], pilares: [], tecnicas: [], nota_detalhes: [], melhorar_diario: []},
  acoes: []}));

// Kanban fictício (relógio dos testes: 14/11/2026)
export const CAMILA = C.camila, BRUNO = C.bruno;
const tsK = d => new Date(d + 'T10:00:00-03:00').getTime();
const kc = (kid, d) => row(kid, {prioridade: 'media', participantes: [], etiquetas: [], checklist: [], comentarios: [], historico: [], ...d});
tabelas.kanban_cards = [
  kc('k1', {titulo: 'Enviar proposta do apto Gleba Palhano', coluna: 'afazer', ordem: 1, prioridade: 'alta', prazo: '2026-11-14', responsavelId: C.ana, participantes: [C.camila], criadoPor: GESTOR, criadoNome: 'Ricardo Almeida', criadoTs: tsK('2026-11-10'),
    etiquetas: ['Cliente'], checklist: [{id: 'c1', texto: 'Simulação de financiamento', feito: true}, {id: 'c2', texto: 'Matrícula atualizada', feito: false}],
    comentarios: [{id: 'm1', autorId: C.camila, autorNome: 'Camila Duarte', texto: 'A cliente pediu para incluir a vaga extra.', ts: tsK('2026-11-12')}],
    historico: [{ts: tsK('2026-11-10'), autorNome: 'Ricardo Almeida', acao: 'criou', paraNome: 'A fazer'}]}),
  kc('k2', {titulo: 'Fotos profissionais da casa Jardim Bandeirantes', coluna: 'afazer', ordem: 2, prazo: '2026-11-20', responsavelId: C.bruno, criadoPor: C.bruno, criadoNome: 'Bruno Castro', criadoTs: tsK('2026-11-11'), etiquetas: ['Documentação']}),
  kc('k3', {titulo: 'Renovar autorização de venda — Sobrado Centro', coluna: 'andamento', ordem: 1, prioridade: 'urgente', prazo: '2026-11-12', responsavelId: C.ana, criadoPor: C.ana, criadoNome: 'Ana Ribeiro', criadoTs: tsK('2026-11-08'), etiquetas: ['Documentação', 'Urgente']}),
  kc('k4', {titulo: 'Conferir comissão da venda de outubro', coluna: 'revisao', ordem: 1, prioridade: 'baixa', responsavelId: C.camila, criadoPor: GESTOR, criadoNome: 'Ricardo Almeida', criadoTs: tsK('2026-11-05'), etiquetas: ['Financeiro']}),
  kc('k5', {titulo: 'Treinamento de captação para novos corretores', coluna: 'concluido', ordem: 1, responsavelId: GESTOR, participantes: [C.diego, C.elaine], criadoPor: GESTOR, criadoNome: 'Ricardo Almeida', criadoTs: tsK('2026-11-01'), concluidoTs: tsK('2026-11-07')}),
  kc('k6', {titulo: 'Card arquivado antigo', coluna: 'concluido', ordem: 2, arquivado: true, responsavelId: C.ana, criadoPor: C.ana, criadoNome: 'Ana Ribeiro', criadoTs: tsK('2026-10-01')})
];
const nt = (nid, usuario, tipo, titulo, texto, card_id, minAtras, lida = false, ator_nome = 'Camila Duarte') => ({id: nid, usuario, tipo, titulo, texto, card_id, ator: C.camila, ator_nome, lida, criado_em: new Date(tsK('2026-11-14') + 7.33 * 3600e3 - minAtras * 60e3).toISOString()});
tabelas.notificacoes = [
  nt('n1', GESTOR, 'comentario', 'Camila Duarte comentou em “Enviar proposta do apto Gleba Palhano”', 'A cliente pediu para incluir a vaga extra.', 'k1', 12),
  nt('n2', GESTOR, 'movimento', '“Conferir comissão da venda de outubro” mudou de etapa', 'Camila Duarte moveu de “Em andamento” para “Em revisão”.', 'k4', 95),
  nt('n3', GESTOR, 'atribuicao', 'Você é o responsável por “Treinamento de captação para novos corretores”', 'Camila Duarte colocou você como responsável pelo card.', 'k5', 60 * 30, true),
  nt('n4', C.ana, 'atribuicao', 'Você é o responsável por “Enviar proposta do apto Gleba Palhano”', 'Ricardo Almeida criou o card e colocou você como responsável.', 'k1', 30, false, 'Ricardo Almeida')
];
