// Shared workspace behavior. Permissions remain in the server and existing navigation.
const paths = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  code: 'm8 4-6 8 6 8 M16 4l6 8-6 8 M14 2l-4 20',
  book: 'M4 3h7a3 3 0 0 1 3 3v15a4 4 0 0 0-4-2H3V4a1 1 0 0 1 1-1 M14 6a3 3 0 0 1 3-3h4v16h-3a4 4 0 0 0-4 2',
  trophy: 'M8 3h8v7a4 4 0 0 1-8 0z M8 5H4v3a4 4 0 0 0 4 4 M16 5h4v3a4 4 0 0 1-4 4 M12 14v6 M8 21h8',
  chart: 'M4 3v18h17 M8 16v-4 M13 16V8 M18 16V4',
  wallet: 'M3 6a2 2 0 0 1 2-2h14v4 M3 6v13a2 2 0 0 0 2 2h16V8H5a2 2 0 0 1-2-2 M17 13h4v4h-4z',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
  heart:
    'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8',
  calendar: 'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2 M7 14h3 M14 14h3 M7 17h3',
  chat: 'M21 11a9 9 0 0 1-9 9H4l-3 2 2-6a9 9 0 1 1 18-5 M7 10h10 M7 14h6',
  shield: 'm12 2 9 4v6c0 6-9 10-9 10S3 18 3 12V6z m-4 10 3 3 5-6',
  ticket: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M15 5v3 M15 11v2 M15 16v3',
  mail: 'M3 5h18v14H3z m0 1 9 7 9-7',
  sparkle: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z M20 2v4 M18 4h4',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2',
  key: 'M10 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M9 10l12 11 M15 16l3-3 M18 19l3-3',
  flag: 'M4 22V3c5-5 11 5 16 0v11c-5 5-11-5-16 0',
  list: 'M8 5h13 M8 12h13 M8 19h13 M3 5h.01 M3 12h.01 M3 19h.01',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3l1-2h4l1 2 3 2 2 1 2 4-2 2v3l1 2-3 3-2-1h-3l-2 1-4-2v-2l-2-3-2-1V8l2-1 2-3z',
  camera: 'M3 6h4l2-3h6l2 3h4v15H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  crown: 'm2 6 5 4 5-7 5 7 5-4-3 14H5z M5 16h14',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 m-2 5 7 7',
  moon: 'M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1 1 M18 18l1 1 M5 19l1-1 M18 6l1-1',
};
const map = {
  overview: 'grid',
  members: 'users',
  challenges: 'code',
  jailbreak: 'book',
  'server-logs': 'list',
  battles: 'trophy',
  levels: 'chart',
  squads: 'users',
  economy: 'wallet',
  achievements: 'trophy',
  reputation: 'heart',
  events: 'calendar',
  giveaways: 'sparkle',
  questions: 'chat',
  ai: 'sparkle',
  moderation: 'shield',
  tickets: 'ticket',
  communications: 'mail',
  stickers: 'sparkle',
  identity: 'person',
  staff: 'users',
  access: 'key',
  roles: 'flag',
  audit: 'list',
  settings: 'settings',
  social: 'camera',
  anonymous: 'mail',
  rankings: 'chart',
  commands: 'code',
  badges: 'star',
  vip: 'crown',
  'staff-center': 'clock',
  recruitment: 'users',
  'welcome-messages': 'heart',
  automod: 'shield',
  collectibles: 'sparkle',
  engagement: 'chat',
  hierarchy: 'list',
  verification: 'shield',
  clans: 'flag',
  fun: 'heart',
  profile: 'person',
  activity: 'chart',
  shop: 'wallet',
  wardrobe: 'sparkle',
  community: 'users',
};
function icon(name) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    n.setAttribute(k, v);
  const p = document.createElementNS(n.namespaceURI, 'path');
  p.setAttribute('d', paths[name] || paths.grid);
  n.append(p);
  return n;
}
function init() {
  const member = document.body.dataset.app === 'member';
  const dev = document.body.dataset.app === 'dev';
  const nav = document.querySelector(member ? '.sidebar nav' : '#nav');
  if (!nav) return;
  const navButtons = () => [...nav.querySelectorAll('[data-page],[data-tab]')];
  const allowed = (b) => !b.classList.contains('hidden') && !b.closest('.hidden');
  function decorate() {
    for (const b of navButtons()) {
      const key = b.dataset.page || b.dataset.tab;
      if (!b.dataset.workspaceLabel) {
        const span = b.querySelector('.nav-icon') || b.querySelector('span:first-child');
        if (span) span.replaceChildren(icon(map[key]));
        const label = b.cloneNode(true);
        label.querySelectorAll('.nav-count, .nav-icon, svg').forEach((n) => n.remove());
        b.dataset.workspaceLabel = label.textContent.trim();
      }
      if (b.classList.contains('active')) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  }
  decorate();
  const observer = new MutationObserver(decorate);
  observer.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  const filterWrap = document.createElement('label');
  filterWrap.className = 'workspace-nav-search';
  const filter = document.createElement('input');
  filter.type = 'search';
  filter.placeholder = member ? 'Buscar no meu espaço' : 'Encontrar ferramenta';
  filter.setAttribute('aria-label', filter.placeholder);
  filterWrap.append(icon('search'), filter);
  nav.before(filterWrap);
  filter.oninput = () => {
    const query = filter.value.trim().toLocaleLowerCase('pt-BR');
    for (const b of navButtons())
      b.classList.toggle(
        'nav-filtered',
        !b.dataset.workspaceLabel.toLocaleLowerCase('pt-BR').includes(query),
      );
    for (const label of nav.querySelectorAll('.nav-label'))
      label.classList.toggle('nav-filtered', Boolean(query));
  };
  const main = document.querySelector('main');
  if (main) {
    main.id ||= 'workspace-main';
    main.tabIndex = -1;
  }
  const skip = document.createElement('a');
  skip.href = '#workspace-main';
  skip.className = 'skip-link';
  skip.textContent = 'Pular para o conteúdo';
  document.body.prepend(skip);
  const actions = document.querySelector('.top-actions');
  const palette = document.createElement('dialog');
  palette.className = 'workspace-palette';
  const title = document.createElement('h2');
  title.textContent = 'Ir para uma ferramenta';
  title.id = 'workspace-palette-title';
  palette.setAttribute('aria-labelledby', title.id);
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Digite o nome da seção…';
  input.setAttribute('aria-label', 'Buscar seção');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button ghost';
  close.textContent = 'Fechar · Esc';
  close.onclick = () => palette.close();
  const results = document.createElement('div');
  results.className = 'workspace-palette-results';
  palette.append(title, close, input, results);
  document.body.append(palette);
  function showResults() {
    results.replaceChildren();
    const available = navButtons().filter(
      (b) => allowed(b) && b.dataset.workspaceLabel.toLowerCase().includes(input.value.toLowerCase()),
    );
    for (const source of available) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'workspace-result';
      b.append(
        icon(map[source.dataset.page || source.dataset.tab]),
        document.createTextNode(source.dataset.workspaceLabel),
      );
      b.onclick = () => {
        palette.close();
        filter.value = '';
        filter.oninput();
        source.click();
        main?.focus({ preventScroll: true });
      };
      results.append(b);
    }
    if (!available.length) {
      const p = document.createElement('p');
      p.textContent = 'Nenhuma seção disponível para esta busca.';
      results.append(p);
    }
  }
  const launch = document.createElement('button');
  launch.type = 'button';
  launch.className = 'workspace-find';
  launch.append(
    icon('search'),
    document.createTextNode('Buscar'),
    Object.assign(document.createElement('kbd'), { textContent: 'Ctrl K' }),
  );
  launch.setAttribute('aria-label', 'Buscar ferramentas (Control K)');
  launch.onclick = () => {
    input.value = '';
    showResults();
    palette.showModal();
    input.focus();
  };
  input.oninput = showResults;
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      results.querySelector('button')?.focus();
    }
    if (e.key === 'Enter') results.querySelector('button')?.click();
  };
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (palette.open) palette.close();
      else launch.click();
    }
  });
  const theme = document.createElement('button');
  theme.type = 'button';
  theme.className = 'workspace-theme';
  const storageKey = `workspace-theme-${document.body.dataset.app}`;
  function setTheme(value) {
    document.documentElement.dataset.theme = value;
    theme.replaceChildren(icon(value === 'light' ? 'moon' : 'sun'));
    theme.setAttribute('aria-label', value === 'light' ? 'Usar tema escuro' : 'Usar tema claro');
    try {
      localStorage.setItem(storageKey, value);
    } catch {}
  }
  let preference;
  try {
    preference = localStorage.getItem(storageKey);
  } catch {}
  setTheme(preference === 'light' ? 'light' : 'dark');
  theme.onclick = () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  actions?.prepend(launch, theme);
  if (!member) {
    const sidebar = document.getElementById('sidebar'),
      menu = document.getElementById('menu');
    const closeMenu = document.createElement('button');
    closeMenu.type = 'button';
    closeMenu.className = 'workspace-nav-close';
    closeMenu.textContent = '×';
    closeMenu.setAttribute('aria-label', 'Fechar menu');
    closeMenu.onclick = () => {
      sidebar.classList.remove('open');
      menu?.focus();
    };
    sidebar.append(closeMenu);
    document.addEventListener('pointerdown', (e) => {
      if (sidebar.classList.contains('open') && !sidebar.contains(e.target) && !menu?.contains(e.target))
        sidebar.classList.remove('open');
    });
    const mobile = matchMedia('(max-width:850px)');
    const syncMenu = () => {
      sidebar.inert = mobile.matches && !sidebar.classList.contains('open');
      menu?.setAttribute('aria-expanded', String(sidebar.classList.contains('open')));
    };
    syncMenu();
    mobile.addEventListener('change', syncMenu);
    new MutationObserver(syncMenu).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
        menu?.focus();
      }
    });
  }
  if (!member) {
    document.querySelector('.brand small').textContent = dev
      ? 'DEV WORKSPACE · 8443'
      : 'ADMINISTRAÇÃO · 8444';
    const overview = document.getElementById('overview');
    const shortcuts = document.createElement('section');
    shortcuts.className = 'workspace-shortcuts';
    shortcuts.setAttribute('aria-label', 'Acesso rápido');
    const h = document.createElement('h2');
    h.textContent = dev ? 'Seu próximo passo' : 'À mão, quando precisar';
    shortcuts.append(h);
    for (const [id, label, note] of dev
      ? [
          ['jailbreak', 'Publicações dev', 'Prompts, apps, versões e tutoriais'],
          ['server-logs', 'Logs do servidor', 'Membros, canais, cargos e moderação'],
          ['challenges', 'Desafios', 'Aprendizado em comunidade'],
          ['questions', 'Central de dúvidas', 'Conecte perguntas e respostas'],
        ]
      : [
          ['social', 'Instagram', 'Publicações e destaques da semana'],
          ['staff-center', 'Central da staff', 'Ponto, metas e progresso da equipe'],
          ['economy', 'Economia e loja', 'Itens, profissões e recompensas'],
        ]) {
      const source = navButtons().find((b) => b.dataset.page === id);
      if (!source) continue;
      const b = document.createElement('button');
      b.className = 'workspace-shortcut';
      b.type = 'button';
      b.append(icon(map[id]));
      const text = document.createElement('span'),
        strong = document.createElement('strong'),
        small = document.createElement('small');
      strong.textContent = label;
      small.textContent = note;
      text.append(strong, small);
      b.append(text);
      b.onclick = () => {
        if (allowed(source)) source.click();
      };
      shortcuts.append(b);
      const sync = () => b.classList.toggle('hidden', !allowed(source));
      sync();
      new MutationObserver(sync).observe(source, { attributes: true, attributeFilter: ['class'] });
    }
    overview?.prepend(shortcuts);
  }
  if (member) {
    const note = document.querySelector('.sidebar-note');
    if (note) {
      note.replaceChildren(icon('sparkle'));
      const p = document.createElement('p');
      p.textContent = 'Seu espaço. Sua identidade.';
      const small = document.createElement('small');
      small.textContent = 'Personalize o perfil e acompanhe suas conquistas.';
      note.append(p, small);
    }
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
