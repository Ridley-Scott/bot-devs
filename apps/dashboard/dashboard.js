import { renderAssistant } from './assistant.js';
import { renderServerLogs } from './server-logs.js';
import { renderSettings } from './settings.js';
import { renderLibrary } from './library.js';
import { renderAnnouncements, renderEventDesk } from './community-desk.js';
const $ = (id) => document.getElementById(id);
document.querySelector('#settings-module option[value="ai"]')?.remove();
document.querySelector('.module-card[data-module="ai"]')?.remove();
let readSettings = () => ({});
const pages = [
  ['overview', 'Visão geral', '◫', 'WORKSPACE'],
  ['members', 'Membros', '♧'],
  ['jailbreak', 'Publicações dev', '⌘', 'BIBLIOTECA'],
  ['challenges', 'Desafios', '⌘', 'COMUNIDADE'],
  ['battles', 'Duelos e torneios', '⚔'],
  ['levels', 'XP e níveis', '↗'],
  ['squads', 'Squads', '◇'],
  ['economy', 'Economia e loja', '◉'],
  ['achievements', 'Conquistas', '☆'],
  ['reputation', 'Reputação', '♡'],
  ['events', 'Eventos e quizzes', '▦'],
  ['giveaways', 'Sorteios', '☆'],
  ['questions', 'Central de dúvidas', '?'],
  ['ai', 'Assistente de IA', '✧', 'ADMINISTRAÇÃO'],
  ['moderation', 'Moderação', '⬡'],
  ['tickets', 'Tickets', '▤'],
  ['communications', 'Anúncios e embeds', '✉'],
  ['stickers', 'Figurinhas e animações', '✦'],
  ['identity', 'Identidade do bot', '◐'],
  ['staff', 'Equipe e staff', '♧'],
  ['access', 'Acesso ao painel', '⌑'],
  ['roles', 'Gerenciar cargos', '⚑'],
  ['server-logs', 'Logs do servidor', '≡'],
  ['audit', 'Auditoria do painel', '≡'],
  ['settings', 'Configurações', '⚙'],
];
let page = 'overview',
  guildId = '',
  csrf = '',
  authenticated = false,
  guilds = [],
  demo = new URLSearchParams(location.search).has('demo'),
  rows = [],
  settings = { base: {}, modules: [] },
  toastTimer;
const fmt = new Intl.NumberFormat('pt-BR');
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 6500);
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...options.headers },
  });
  const data = await response.json();
  if (response.status === 401 || data.code === 'PANEL_FORBIDDEN') {
    location.assign(`/login?${response.status === 401 ? 'expired' : 'denied'}=1`);
  }
  if (!response.ok) throw Error(data.error ?? 'Não foi possível carregar.');
  return data;
}
for (const [id, label, icon, section] of pages) {
  if (section) {
    const title = document.createElement('div');
    title.className = 'nav-label';
    title.textContent = section;
    $('nav').append(title);
  }
  const button = document.createElement('button');
  button.className = 'nav-item';
  button.dataset.page = id;
  const symbol = document.createElement('span');
  symbol.className = 'nav-icon';
  symbol.textContent = icon;
  const text = document.createElement('span');
  text.textContent = label;
  button.append(symbol, text);
  button.onclick = () => navigate(id);
  $('nav').append(button);
}
const demoChallenges = [
  {
    id: 'demo-1',
    title: 'Encontre o primeiro valor único',
    language: 'typescript',
    difficulty: 'MEDIO',
    period: 'DAILY',
    status: 'OPEN',
    reward: 120,
  },
  {
    id: 'demo-2',
    title: 'Uma API, infinitas possibilidades',
    language: 'python',
    difficulty: 'DIFICIL',
    period: 'WEEKLY',
    status: 'OPEN',
    reward: 350,
  },
  {
    id: 'demo-3',
    title: 'O bug que ninguém viu',
    language: 'javascript',
    difficulty: 'FACIL',
    period: 'DAILY',
    status: 'SCHEDULED',
    reward: 80,
  },
  {
    id: 'demo-4',
    title: 'Ordenação sem atalhos',
    language: 'rust',
    difficulty: 'MEDIO',
    period: 'DAILY',
    status: 'CLOSED',
    reward: 150,
  },
];
const demoNames = {
  members: ['dev_ana', 'code.lucas', 'marina.ts'],
  battles: ['Duelo TypeScript · rodada 2', 'Torneio de novembro'],
  levels: ['TypeScript enthusiast', 'Backend builder'],
  squads: ['Byte Builders', 'Null Pointers', 'Code Collective'],
  economy: ['Título: Clean Coder', 'Moldura: Terminal', 'Cargo: Verde Linux'],
  achievements: ['Primeiro commit', 'Mestre dos desafios', 'Sempre por perto'],
  reputation: ['Mentoria em TypeScript', 'Solução aceita em Python'],
  events: ['Quiz de JavaScript', 'Workshop: APIs do zero', 'Code Sprint semanal'],
  questions: ['Como tipar esta função genérica?', 'Erro ao conectar no PostgreSQL'],
  ai: ['Tutoria: conceitos de recursão', 'Revisão educativa de código'],
  moderation: ['Advertência revisada', 'Regra de flood ativada'],
  tickets: ['Atendimento #001', 'Atendimento #002'],
  audit: ['guild.configured', 'challenge.created', 'reward.granted'],
};
function demoRows() {
  if (page === 'overview' || page === 'challenges') return demoChallenges;
  if (page === 'members')
    return demoNames.members.map((userId, i) => ({
      userId,
      xp: 2450 - i * 650,
      coins: 420 - i * 100,
      mmr: 1120 - i * 30,
    }));
  if (page === 'audit')
    return demoNames.audit.map((action, i) => ({
      action,
      actorId: 'admin_demo',
      result: 'SUCCESS',
      createdAt: new Date(Date.now() - i * 3600000).toISOString(),
    }));
  return (demoNames[page] ?? []).map((name, i) => ({
    id: `demo-${i}`,
    name,
    type: page,
    status: i === 1 ? 'PENDING' : 'ACTIVE',
    score: i * 40,
    createdAt: new Date().toISOString(),
  }));
}
const statusLabels = {
  OPEN: 'Em andamento',
  SCHEDULED: 'Agendado',
  CLOSED: 'Encerrado',
  DRAFT: 'Rascunho',
  ACTIVE: 'Ativo',
  PENDING: 'Pendente',
  SUCCESS: 'Concluído',
  APPLIED: 'Aplicado',
  FINISHED: 'Finalizado',
  CANCELLED: 'Cancelado',
  VALID: 'Válido',
  COMPLETED: 'Concluído',
  UNLOCKED: 'Desbloqueado',
  REGISTRATION: 'Inscrições abertas',
  INVITED: 'Aguardando aceite',
};
function cell(text, className) {
  const td = document.createElement('td');
  if (className) {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    td.append(span);
  } else td.textContent = text;
  return td;
}
function renderTable() {
  const filtered = rows.filter((r) =>
    JSON.stringify(r).toLowerCase().includes($('search').value.toLowerCase()),
  );
  $('table-head').replaceChildren();
  $('table-body').replaceChildren();
  let cols;
  if (page === 'overview' || page === 'challenges')
    cols = [
      ['title', 'Desafio'],
      ['language', 'Tecnologia'],
      ['period', 'Frequência'],
      ['status', 'Status'],
      ['reward', 'Recompensa'],
    ];
  else if (page === 'members')
    cols = [
      ['userId', 'Membro'],
      ['xp', 'XP'],
      ['coins', 'DevCoins'],
      ['mmr', 'MMR'],
    ];
  else if (page === 'audit')
    cols = [
      ['action', 'Ação'],
      ['actorId', 'Autor'],
      ['result', 'Resultado'],
      ['createdAt', 'Data'],
    ];
  else
    cols = [
      ['name', 'Registro'],
      ['type', 'Tipo'],
      ['status', 'Status'],
      ['score', 'Pontos'],
      ['createdAt', 'Criado em'],
    ];
  const head = document.createElement('tr');
  for (const [, label] of cols) {
    const th = document.createElement('th');
    th.textContent = label;
    head.append(th);
  }
  $('table-head').append(head);
  for (const row of filtered) {
    const tr = document.createElement('tr');
    for (const [key] of cols) {
      let value = row[key] ?? '—';
      let klass = '';
      if (key === 'status' || key === 'result') {
        value = statusLabels[value] ?? value;
        klass =
          'badge' +
          (['CLOSED', 'DRAFT', 'CANCELLED'].includes(row[key])
            ? ' dim'
            : ['PENDING', 'SCHEDULED', 'INVITED'].includes(row[key])
              ? ' warn'
              : '');
      }
      if (key === 'language') klass = 'tag';
      if (key === 'period') value = value === 'DAILY' ? 'Diário' : 'Semanal';
      if (key === 'reward') value = `${fmt.format(value)} pts`;
      if (key === 'createdAt' && value !== '—')
        value = new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
      tr.append(cell(String(value), klass));
    }
    $('table-body').append(tr);
  }
  if (!filtered.length) {
    const tr = document.createElement('tr'),
      td = cell(
        authenticated || demo ? 'Nenhum registro encontrado.' : 'Conecte seu servidor para ver os registros.',
        '',
      );
    td.className = 'empty';
    td.colSpan = cols.length;
    tr.append(td);
    $('table-body').append(tr);
  }
  $('row-count').textContent = `${filtered.length} registro${filtered.length === 1 ? '' : 's'}`;
}
function renderMetrics(data) {
  $('metrics').replaceChildren();
  for (const [label, value, icon, note] of [
    [
      data?.serverMembers != null ? 'Membros do servidor' : 'Membros com atividade',
      data?.serverMembers ?? data?.members,
      '♧',
      data?.serverMembers != null
        ? 'Total aproximado informado pelo Discord'
        : 'Pessoas com atividade registrada no bot',
    ],
    ['Desafios abertos', data?.activeChallenges, '⌘', 'Prontos para novas soluções'],
    ['Desafios criados', data?.challenges, '↗', 'Aprendizado em cada tentativa'],
    ['DevCoins em circulação', data?.totalCoins, '◉', 'Recompensas da comunidade'],
  ]) {
    const card = document.createElement('div');
    card.className = 'metric';
    const top = document.createElement('div');
    top.className = 'metric-top';
    top.append(document.createTextNode(label));
    const symbol = document.createElement('span');
    symbol.className = 'metric-icon';
    symbol.textContent = icon;
    top.append(symbol);
    const v = document.createElement('div');
    v.className = 'metric-value';
    v.textContent = value == null ? '—' : fmt.format(value);
    const n = document.createElement('div');
    n.className = 'metric-note';
    n.textContent = note;
    card.append(top, v, n);
    $('metrics').append(card);
  }
  const activity = demo
    ? [12, 20, 16, 29, 24, 38, 32]
    : (data?.activity?.map((d) => d.count) ?? [0, 0, 0, 0, 0, 0, 0]);
  const max = Math.max(...activity, 1);
  $('chart').replaceChildren();
  activity.forEach((value, i) => {
    const col = document.createElement('div');
    col.className = 'bar-col';
    const count = document.createElement('div');
    count.className = 'bar-value';
    count.textContent = value || '';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.height = `${Math.max(1, (value / max) * 125)}px`;
    const label = document.createElement('div');
    label.className = 'bar-label';
    const day = new Date();
    day.setDate(day.getDate() - 6 + i);
    label.textContent = day.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    col.append(count, bar, label);
    $('chart').append(col);
  });
  $('chart-caption').textContent = demo
    ? '171 submissões nesta semana'
    : data?.updatedAt
      ? activity.some((count) => count > 0)
        ? 'Atividade registrada no servidor'
        : 'Nenhuma submissão nos últimos 7 dias'
      : 'Aguardando dados do servidor';
}
async function navigate(next) {
  page = next;
  history.replaceState(null, '', `#${page}`);
  $('sidebar').classList.remove('open');
  $('setup-notice').classList.add('hidden');
  $('search').value = '';
  document
    .querySelectorAll('.nav-item')
    .forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  const label = pages.find((p) => p[0] === page)[1];
  $('crumb').textContent = label;
  $('title').replaceChildren();
  $('title').textContent = page === 'overview' ? 'Dev workspace' : label;
  $('subtitle').textContent =
    page === 'overview'
      ? 'Desafios, conhecimento e colaboração no mesmo lugar.'
      : `Acompanhe e gerencie ${label.toLowerCase()} da sua comunidade.`;
  $('jailbreak-panel').classList.toggle('hidden', page !== 'jailbreak');
  $('overview').classList.toggle('hidden', page !== 'overview');
  $('welcome').classList.toggle('hidden', authenticated || demo || page !== 'overview');
  $('settings').classList.toggle('hidden', page !== 'settings');
  const owner = guilds.find((guild) => guild.id === guildId)?.owner;
  document.querySelector('[data-page="access"]').classList.toggle('hidden', !owner && !demo);
  const customPages = [
    'ai',
    'server-logs',
    'jailbreak',
    'communications',
    'events',
    'giveaways',
    'identity',
    'staff',
    'roles',
    'access',
    'stickers',
  ];
  $('records').classList.toggle('hidden', page === 'settings' || customPages.includes(page));
  for (const item of customPages) $(item + '-panel').classList.toggle('hidden', page !== item);
  if (customPages.includes(page)) {
    if (['communications', 'events', 'giveaways'].includes(page)) {
      $('primary').classList.add('hidden');
      if (page === 'communications') {
        $('subtitle').textContent = 'Monte um cartão, escolha o canal e publique pelo bot.';
        await renderAnnouncements($('communications-panel'), { api, guildId, demo, toast, fileData });
      } else {
        $('subtitle').textContent =
          page === 'giveaways'
            ? 'Defina o prêmio, receba inscrições e publique os ganhadores no Discord.'
            : 'Agende atividades e acompanhe as inscrições pelo painel.';
        await renderEventDesk($(page + '-panel'), { api, guildId, demo, toast, mode: page });
      }
      return;
    }
    if (page === 'ai') {
      $('primary').classList.add('hidden');
      $('subtitle').textContent = 'Pergunte, revise e investigue com o auxiliar TokenBypass.';
      await renderAssistant($('ai-panel'), { api, guildId, demo, toast });
      return;
    }
    if (page === 'server-logs') {
      $('primary').classList.add('hidden');
      $('subtitle').textContent = 'Mudanças, responsáveis e histórico técnico do servidor.';
      await renderServerLogs($('server-logs-panel'), { api, guildId, demo, toast });
      return;
    }
    if (page === 'jailbreak') {
      $('primary').classList.add('hidden');
      $('subtitle').textContent = 'O conhecimento da comunidade, do Discord para sua biblioteca.';
      await renderLibrary($('jailbreak-panel'), { api, guildId, demo, toast });
      return;
    }
    if (page === 'stickers' && authenticated && guildId && !demo) await refreshStickers();
    $('primary').classList.add('hidden');
    if (page === 'access' && authenticated && guildId && !demo) {
      try {
        const settings = await api(`/api/guilds/${guildId}/access`);
        $('access-roles').replaceChildren(
          ...settings.roles.map((role) => {
            const option = new Option(role.name, role.id);
            option.selected = settings.roleIds.includes(role.id);
            return option;
          }),
        );
      } catch (error) {
        toast(error.message);
      }
    }
    if (page === 'staff' && authenticated && guildId && !demo) {
      try {
        const cfg = await api(`/api/guilds/${guildId}/staff`);
        const metadata = await api(`/api/guilds/${guildId}/settings`);
        for (const key of ['communicationsRoleIds', 'roleManagerRoleIds', 'moderatorRoleIds']) {
          $('staff-form')
            .elements.namedItem(key)
            .replaceChildren(
              ...metadata.roles.map((role) => {
                const option = new Option(role.name, role.id);
                option.selected = (cfg[key] ?? []).includes(role.id);
                return option;
              }),
            );
        }
      } catch (error) {
        toast(error.message);
      }
    }
    return;
  }
  $('primary').classList.toggle('hidden', !['overview', 'challenges'].includes(page));
  $('table-title').textContent = page === 'overview' ? 'Desafios em destaque' : label;
  $('table-subtitle').textContent =
    page === 'audit'
      ? 'Ações registradas com autor, data e resultado.'
      : 'O que está acontecendo no seu servidor.';
  try {
    if (demo) {
      rows = demoRows();
      renderMetrics({ members: 128, activeChallenges: 2, challenges: 18, totalCoins: 12480 });
      if (page === 'settings') {
        settings = {
          base: {
            channelId: '12345678901234567',
            timezone: 'America/Sao_Paulo',
            dailyTime: '09:00',
            maxAttempts: 3,
            hintPenalty: 10,
          },
          modules: [],
          channels: [{ id: '12345678901234567', name: 'desafios', type: 0 }],
          roles: [
            { id: '22222222222222222', name: 'Mentores' },
            { id: '33333333333333333', name: 'Equipe' },
          ],
        };
        showSettings();
      }
    } else if (authenticated && guildId) {
      if (page === 'overview') {
        const data = await api(`/api/guilds/${guildId}/analytics`);
        renderMetrics(data);
      }
      if (page === 'settings') {
        settings = await api(`/api/guilds/${guildId}/settings`);
        showSettings();
      } else {
        const endpoint =
          page === 'overview'
            ? 'challenges'
            : page === 'audit'
              ? 'audit-logs'
              : ['members', 'challenges'].includes(page)
                ? page
                : `modules/${page}`;
        rows = await api(`/api/guilds/${guildId}/${endpoint}`);
      }
    } else {
      rows = [];
      renderMetrics(null);
      if (page === 'settings') {
        $('settings-fields').replaceChildren();
      }
    }
    $('updated').textContent = demo
      ? 'Dados ilustrativos'
      : authenticated
        ? `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        : 'Aguardando conexão';
    renderTable();
  } catch (error) {
    rows = [];
    renderTable();
    toast(error.message);
  }
}
function showSettings() {
  const module = $('settings-module').value;
  document
    .querySelectorAll('.module-card')
    .forEach((card) => card.classList.toggle('selected', card.dataset.module === module));
  const current =
    module === 'base' ? settings.base : (settings.modules.find((m) => m.key === module)?.data ?? {});
  readSettings = renderSettings($('settings-fields'), module, current, settings);
  $('settings-confirm').checked = false;
}
async function login() {
  try {
    const result = await api('/auth/discord', { method: 'POST', body: '{}' });
    location.assign(result.url);
  } catch (error) {
    toast(error.message);
  }
}
$('login').onclick = login;
$('connect').onclick = login;
$('demo').onclick = () => location.assign('/?demo=1');
$('exit-demo').onclick = () => location.assign('/');
$('menu').onclick = () => $('sidebar').classList.toggle('open');
$('search').oninput = renderTable;
$('refresh').onclick = () => navigate(page);
$('guild').onchange = () => {
  guildId = $('guild').value;
  navigate(page);
};
$('settings-module').onchange = showSettings;
document.querySelectorAll('[data-goto]').forEach((b) => (b.onclick = () => navigate(b.dataset.goto)));
$('primary').onclick = () => {
  if (demo) return toast('Demonstração somente para leitura. Conecte um servidor para criar desafios.');
  if (!authenticated || !guildId) return toast('Conecte sua conta Discord e escolha um servidor.');
  $('challenge-dialog').showModal();
};
$('close-dialog').onclick = () => $('challenge-dialog').close();
$('challenge-form').onsubmit = async (e) => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(e.target));
  try {
    const result = await api(`/api/guilds/${guildId}/challenges`, {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        reward: Number(form.reward),
        closesAt: new Date(form.closesAt).toISOString(),
        mode: 'QUIZ',
        options: form.options
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    $('challenge-dialog').close();
    toast(`Rascunho criado: ${result.id}`);
    await navigate('challenges');
  } catch (error) {
    toast(error.message);
  }
};
$('settings-form').onsubmit = async (e) => {
  e.preventDefault();
  if (demo) return toast('Demonstração somente para leitura.');
  if (!authenticated || !guildId) return toast('Entre e selecione um servidor.');
  try {
    await api(`/api/guilds/${guildId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({
        module: $('settings-module').value,
        settings: readSettings(),
        confirm: $('settings-confirm').checked,
      }),
    });
    toast('Configurações salvas e registradas na auditoria.');
    if ($('settings-module').value === 'base') {
      const guild = guilds.find((g) => g.id === guildId);
      if (guild) guild.configured = true;
      $('setup-notice').classList.add('hidden');
      settings = await api(`/api/guilds/${guildId}/settings`);
      showSettings();
    } else {
      settings = await api(`/api/guilds/${guildId}/settings`);
      showSettings();
    }
    $('settings-confirm').checked = false;
  } catch (error) {
    toast(error.message);
  }
};
$('logout').onclick = async () => {
  try {
    await api('/auth/logout', { method: 'POST', body: '{}' });
    location.assign('/login');
  } catch (error) {
    toast(error.message);
  }
};
$('export').onclick = () => {
  if (!rows.length) return toast('Não há registros para exportar.');
  const keys = Object.keys(rows[0]);
  const escape = (v) =>
    `"${String(v ?? '')
      .replace(/^[=+@-]/, "'$&")
      .replaceAll('"', '""')}"`;
  const csv = [
    keys.map(escape).join(';'),
    ...rows.map((r) =>
      keys.map((k) => escape(typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k])).join(';'),
    ),
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `dev-community-${page}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function boot() {
  if (demo) {
    $('demo-notice').classList.remove('hidden');
    $('environment').textContent = 'DEMO';
    $('guild').replaceChildren(new Option('Dev Collective · demo', 'demo'));
    $('connection').textContent = 'Modo demonstração';
    guildId = 'demo';
  } else {
    try {
      const result = await api('/api/bootstrap');
      authenticated = result.authenticated;
      if (!authenticated) {
        location.replace('/login');
        return;
      }
      csrf = result.csrf ?? '';
      if (authenticated) {
        $('environment').textContent = 'ONLINE';
        $('login').classList.add('hidden');
        $('logout').classList.remove('hidden');
        $('connection').textContent = 'Discord conectado';
        guilds = await api('/api/guilds');
        $('guild').replaceChildren(...guilds.map((g) => new Option(g.name, g.id)));
        if (!guilds.length) {
          $('guild').append(new Option('Nenhum servidor', ''));
          toast('Adicione o bot ao seu servidor e entre com uma conta que tenha Gerenciar Servidor.');
        }
        guildId = guilds[0]?.id ?? '';
      }
    } catch (error) {
      toast(error.message);
    }
  }
  await navigate(pages.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
}
async function fileData(file) {
  if (file.size > 8 * 1024 * 1024) throw Error('Imagem acima de 8 MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function formAction(id, fn) {
  $(id).onsubmit = async (event) => {
    event.preventDefault();
    if (demo) return toast('Demonstração somente para leitura.');
    if (!authenticated || !guildId) return toast('Conecte sua conta Discord e escolha um servidor.');
    const button = event.target.querySelector('button[type="submit"],button:not([type])');
    if (button) button.disabled = true;
    try {
      const result = await fn(Object.fromEntries(new FormData(event.target)));
      toast(result.url ? `Mensagem publicada: ${result.url}` : 'Alteração aplicada e registrada.');
    } catch (error) {
      toast(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  };
}
formAction('identity-form', async (data) => {
  const body = { confirm: true };
  if (data.nickname) body.nickname = data.nickname;
  if (data.username) body.username = data.username;
  const avatar = $('bot-avatar').files[0];
  if (data.removeAvatar && avatar) throw Error('Escolha enviar uma foto ou remover a foto.');
  if (data.removeAvatar) body.avatar = null;
  else if (avatar) body.avatar = await fileData(avatar);
  return api(`/api/guilds/${guildId}/bot-profile`, { method: 'PATCH', body: JSON.stringify(body) });
});
formAction('staff-form', async (data) =>
  api(`/api/guilds/${guildId}/staff`, {
    method: 'PUT',
    body: JSON.stringify({
      settings: Object.fromEntries(
        ['communicationsRoleIds', 'roleManagerRoleIds', 'moderatorRoleIds'].map((key) => [
          key,
          [...$('staff-form').elements.namedItem(key).selectedOptions].map((option) => option.value),
        ]),
      ),
      confirm: true,
    }),
  }),
);
formAction('access-form', async () =>
  api(`/api/guilds/${guildId}/access`, {
    method: 'PUT',
    body: JSON.stringify({
      roleIds: [...$('access-roles').selectedOptions].map((option) => option.value),
      confirm: true,
    }),
  }),
);
formAction('roles-form', async (data) => {
  const { action, ...fields } = data;
  return api(`/api/guilds/${guildId}/roles`, {
    method: 'POST',
    body: JSON.stringify({
      action,
      data: {
        ...Object.fromEntries(
          Object.entries(fields).filter(
            ([key, value]) =>
              value && !(key === 'color' && ['adicionar', 'remover', 'excluir'].includes(action)),
          ),
        ),
        confirm: true,
      },
    }),
  });
});
$('load-roles').onclick = async () => {
  try {
    if (demo) return toast('Conecte um servidor para consultar cargos reais.');
    const roles = await api(`/api/guilds/${guildId}/roles`);
    $('roles-result').textContent = roles.map((r) => `${r.name} · ${r.id}`).join('\n');
  } catch (error) {
    toast(error.message);
  }
};
let staffAfter;
$('staff-members').onclick = async () => {
  try {
    if (demo) return toast('Conecte o Discord para consultar membros reais.');
    const data = await api(`/api/guilds/${guildId}/staff-members${staffAfter ? '?after=' + staffAfter : ''}`);
    $('staff-members-result').textContent = data.members
      .map((m) => `${m.name} · ${m.id} · ${m.staff ? m.functions.join(', ') : 'Membro'}`)
      .join('\n');
    staffAfter = data.next;
    $('staff-members').textContent = staffAfter ? 'Próxima página de membros' : 'Consultar membros e funções';
  } catch (error) {
    toast(error.message);
  }
};
boot();

async function refreshStickers() {
  try {
    const batches = await api(`/api/guilds/${guildId}/stickers`);
    $('stickers-progress').replaceChildren();
    if (!batches.length) $('stickers-progress').textContent = 'Seus pacotes aparecerão aqui.';
    for (const batch of batches) {
      const card = document.createElement('section');
      card.className = 'import-card';
      const count = batch.items.filter((item) => item.status !== 'PENDING').length;
      const title = document.createElement('h3');
      title.textContent = `${count}/${batch.items.length} processadas · ${batch.status}`;
      const progress = document.createElement('progress');
      progress.max = Math.max(1, batch.items.length);
      progress.value = count;
      card.append(title, progress);
      for (const item of batch.items) {
        const line = document.createElement('p');
        line.textContent = `${item.name} · ${item.status}${item.error ? ' · ' + item.error : ''}`;
        card.append(line);
      }
      if (['ACTIVE', 'PAUSED'].includes(batch.status)) {
        const cancel = document.createElement('button');
        cancel.className = 'button ghost';
        cancel.textContent = 'Cancelar importação';
        cancel.onclick = async () => {
          await api(`/api/guilds/${guildId}/stickers/${batch.id}`, { method: 'DELETE' });
          await refreshStickers();
        };
        card.append(cancel);
      }
      $('stickers-progress').append(card);
    }
  } catch (error) {
    toast(error.message);
  }
}
formAction('stickers-form', async () => {
  const file = $('stickers-zip').files[0];
  if (!file || file.size > 10 * 1024 * 1024) throw Error('Escolha um ZIP de até 10 MB.');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const result = await api(`/api/guilds/${guildId}/stickers`, {
    method: 'POST',
    body: JSON.stringify({ data, target: $('import-target').value, confirm: true }),
  });
  await refreshStickers();
  return result;
});
$('stickers-refresh').onclick = refreshStickers;
setInterval(() => {
  if (page === 'stickers' && authenticated && guildId && !document.hidden) void refreshStickers();
}, 5000);
const moduleDescriptions = {
  base: 'Canal, horários e recompensas',
  levels: 'Experiência e cargos automáticos',
  questions: 'Ajuda e mentoria',
  ai: 'Canais e limites do assistente',
  moderation: 'Proteção e regras do servidor',
  tickets: 'Atendimento privado',
  reputation: 'Reconhecimento da comunidade',
  logs: 'Histórico de atividades no Discord',
};
for (const option of $('settings-module').options) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'module-card';
  button.dataset.module = option.value;
  const title = document.createElement('strong');
  title.textContent = option.text;
  const description = document.createElement('span');
  description.textContent = moduleDescriptions[option.value];
  button.append(title, description);
  button.onclick = () => {
    $('settings-module').value = option.value;
    showSettings();
  };
  $('settings-modules').append(button);
}

// Native controls keep the application state; the visible picker uses the panel style.
const guildNative = $('guild');
const guildPicker = document.createElement('div');
guildPicker.className = 'guild-picker';
const guildToggle = document.createElement('button');
guildToggle.type = 'button';
guildToggle.className = 'guild-toggle';
guildToggle.setAttribute('aria-expanded', 'false');
const guildMenu = document.createElement('div');
guildMenu.className = 'guild-menu hidden';
guildMenu.setAttribute('role', 'listbox');
guildPicker.append(guildToggle, guildMenu);
guildNative.after(guildPicker);
guildNative.classList.add('native-hidden');
function syncGuildPicker() {
  guildToggle.textContent = `${guildNative.selectedOptions[0]?.textContent ?? 'Escolha um servidor'} ▾`;
  guildMenu.replaceChildren(
    ...[...guildNative.options].map((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(option.selected));
      button.textContent = option.textContent;
      button.onclick = () => {
        guildNative.value = option.value;
        guildNative.dispatchEvent(new Event('change'));
        guildMenu.classList.add('hidden');
        guildToggle.setAttribute('aria-expanded', 'false');
        syncGuildPicker();
      };
      return button;
    }),
  );
}
guildToggle.onclick = () => {
  guildMenu.classList.toggle('hidden');
  guildToggle.setAttribute('aria-expanded', String(!guildMenu.classList.contains('hidden')));
};
document.addEventListener('click', (event) => {
  if (!guildPicker.contains(event.target)) {
    guildMenu.classList.add('hidden');
    guildToggle.setAttribute('aria-expanded', 'false');
  }
});
guildPicker.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    guildMenu.classList.add('hidden');
    guildToggle.focus();
  }
});
new MutationObserver(syncGuildPicker).observe(guildNative, { childList: true });
syncGuildPicker();
for (const input of document.querySelectorAll('input[type=file]')) {
  const picker = document.createElement('div');
  picker.className = 'file-picker';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button ghost';
  button.textContent = input.accept.includes('zip')
    ? 'Selecionar pacote ZIP'
    : input.multiple
      ? 'Selecionar imagens'
      : 'Selecionar imagem';
  const name = document.createElement('span');
  name.textContent = 'Nenhum arquivo selecionado';
  name.setAttribute('aria-live', 'polite');
  input.before(picker);
  picker.append(input, button, name);
  input.classList.add('native-hidden');
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    input.click();
  };
  input.addEventListener('change', () => {
    name.textContent = [...input.files].map((file) => file.name).join(', ') || 'Nenhum arquivo selecionado';
  });
}
