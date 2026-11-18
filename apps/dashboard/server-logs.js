const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const categories = {
  members: 'Membros',
  roles: 'Cargos',
  channels: 'Canais',
  messages: 'Mensagens',
  voice: 'Calls',
  moderation: 'Moderação',
  server: 'Servidor',
  commands: 'Comandos',
  publications: 'Publicações',
  panel: 'Painel',
};
const sourceLabel = {
  discord: 'Evento do Discord',
  'discord-audit': 'Auditoria nativa',
  panel: 'Painel / serviço',
  bot: 'Bot',
};
const date = (v) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const demoItems = [
  {
    category: 'publications',
    event: 'library.discord_sent',
    title: 'Versão publicada no Discord',
    actorName: 'Scott · @scott.d3v',
    actorId: '22222222222222222',
    targetName: 'SDK da comunidade · v1.4.0',
    source: 'panel',
    level: 'info',
    changes: [
      { field: 'revision', before: '2', after: '3' },
      { field: 'status', before: 'Na fila', after: 'Publicado' },
    ],
  },
  {
    category: 'roles',
    event: 'audit.MemberRoleUpdate',
    title: 'Cargos de membro atualizados',
    actorName: 'Scott · @scott.d3v',
    actorId: '22222222222222222',
    targetName: 'Ana · @ana.dev',
    source: 'discord-audit',
    level: 'info',
    changes: [{ field: 'Cargo', before: 'Membro', after: 'Colaborador' }],
  },
  {
    category: 'voice',
    event: 'voice.update',
    title: 'Entrou na call',
    targetName: 'Lucas · @lucas.dev',
    source: 'discord',
    level: 'info',
    changes: [{ field: 'Canal de voz', before: '—', after: 'Code review' }],
  },
  {
    category: 'messages',
    event: 'message.delete',
    title: 'Mensagem excluída',
    targetName: 'Mensagem do canal de projetos',
    source: 'discord',
    level: 'warning',
    changes: [{ field: 'Anexos', before: '1', after: '0' }],
    note: 'O conteúdo não é armazenado. O Discord não informou quem excluiu.',
  },
].map((data, i) => ({ key: `demo-${i}`, createdAt: new Date(Date.now() - i * 1800000).toISOString(), data }));

export async function renderServerLogs(root, { api, guildId, demo, toast }) {
  root.replaceChildren();
  root.classList.add('server-logs');
  const base = `/api/guilds/${guildId}/server-logs`;
  let page = 0,
    ticket = 0,
    items = [];
  const intro = el('section', null, 'logs-intro');
  const copy = el('div');
  copy.append(
    el('p', 'OBSERVABILIDADE / TOKENBYPASS', 'library-caption'),
    el('h2', 'Cada mudança, com contexto.'),
  );
  const configure = el('button', 'Configurar registros', 'button accent');
  intro.append(copy, configure);
  root.append(intro);
  const metrics = el('div', null, 'logs-metrics'),
    toolbar = el('form', null, 'logs-toolbar'),
    status = el('p', '', 'library-status');
  status.setAttribute('role', 'status');
  const field = (parent, label, input) => {
    const wrap = el('label', label);
    wrap.append(input);
    parent.append(wrap);
    return input;
  };
  const search = field(toolbar, 'Pesquisar', el('input'));
  search.type = 'search';
  search.maxLength = 100;
  search.placeholder = 'Evento, título ou alvo…';
  const category = field(toolbar, 'Categoria', el('select'));
  category.append(new Option('Todas as atividades', ''));
  for (const [v, l] of Object.entries(categories)) category.append(new Option(l, v));
  const from = field(toolbar, 'A partir de', el('input'));
  from.type = 'datetime-local';
  const actor = field(toolbar, 'ID do responsável', el('input'));
  actor.placeholder = 'Opcional';
  actor.pattern = '[0-9]{17,20}';
  const filter = el('button', 'Filtrar', 'button ghost');
  filter.type = 'submit';
  toolbar.append(filter);
  const timeline = el('div', null, 'logs-timeline');
  timeline.setAttribute('aria-label', 'Linha do tempo');
  const pager = el('div', null, 'library-pager'),
    prev = el('button', 'Anterior', 'button ghost'),
    next = el('button', 'Próxima', 'button ghost'),
    refresh = el('button', 'Atualizar', 'button ghost'),
    exportButton = el('button', 'Exportar página CSV', 'button ghost');
  pager.append(prev, next, refresh, exportButton);
  root.append(metrics, toolbar, status, timeline, pager);
  const modal = (title) => {
    const node = el('dialog', null, 'library-dialog logs-dialog'),
      head = el('div', null, 'library-dialog-head'),
      heading = el('h2', title),
      content = el('div', null, 'library-dialog-content'),
      error = el('p', '', 'library-status is-error'),
      close = el('button', 'Fechar', 'button ghost');
    heading.id = `log-${crypto.randomUUID()}`;
    node.setAttribute('aria-labelledby', heading.id);
    error.setAttribute('role', 'alert');
    const finish = () => {
      node.close();
      node.remove();
      configure.focus();
    };
    close.onclick = finish;
    node.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish();
    });
    head.append(heading, close);
    node.append(head, content, error);
    root.append(node);
    node.showModal();
    return { content, error, close: finish };
  };
  function details(row) {
    const d = modal(row.data.title),
      log = row.data;
    const facts = el('dl', null, 'logs-facts');
    for (const [label, value] of [
      ['Quando', date(row.createdAt)],
      ['Categoria', categories[log.category]],
      ['Origem', sourceLabel[log.source]],
      [
        'Responsável',
        log.actorName || (log.actorId ? 'Usuário ' + log.actorId : 'Não informado pelo Discord'),
      ],
      ['Alvo', log.targetName || log.targetId || 'Servidor'],
      ['Canal', log.channelId || '—'],
      ['Evento', log.event],
      ['Referência', row.key],
    ])
      facts.append(el('dt', label), el('dd', value));
    d.content.append(facts);
    if (log.note) d.content.append(el('p', log.note, 'notice'));
    const diff = el('div', null, 'logs-diff');
    for (const change of log.changes) {
      const n = el('section');
      n.append(
        el('h3', change.field),
        el('p', 'Antes', 'library-caption'),
        el('pre', change.before),
        el('p', 'Depois', 'library-caption'),
        el('pre', change.after),
      );
      diff.append(n);
    }
    d.content.append(diff);
  }
  async function load() {
    const request = ++ticket;
    timeline.setAttribute('aria-busy', 'true');
    status.textContent = 'Carregando registros…';
    try {
      const params = new URLSearchParams({ page: String(page), q: search.value.trim() });
      if (category.value) params.set('category', category.value);
      if (actor.value) params.set('actorId', actor.value);
      if (from.value) params.set('from', new Date(from.value).toISOString());
      const filtered = demoItems.filter(
        (r) =>
          (!category.value || r.data.category === category.value) &&
          (!search.value || JSON.stringify(r.data).toLowerCase().includes(search.value.toLowerCase())) &&
          (!actor.value || r.data.actorId === actor.value) &&
          (!from.value || new Date(r.createdAt) >= new Date(from.value)),
      );
      const result = demo
        ? {
            items: page ? [] : filtered,
            total: filtered.length,
            total24h: 4,
            enabled: true,
            canConfigure: true,
          }
        : await api(`${base}?${params}`);
      if (request !== ticket || !root.isConnected) return;
      items = result.items;
      metrics.replaceChildren();
      for (const [value, label] of [
        [result.total, 'Registros encontrados'],
        [result.total24h, 'Eventos nas últimas 24h'],
        [result.enabled ? 'Ativo' : 'Pausado', 'Monitoramento'],
      ]) {
        const item = el('div');
        item.append(el('strong', String(value)), el('span', label));
        metrics.append(item);
      }
      configure.hidden = !result.canConfigure;
      timeline.replaceChildren();
      for (const row of items) {
        const log = row.data,
          b = el('button', null, `logs-event logs-${log.level}`),
          mark = el('span', categories[log.category]?.slice(0, 2).toUpperCase(), 'logs-mark'),
          body = el('div'),
          time = el('time', date(row.createdAt));
        time.dateTime = row.createdAt;
        body.append(
          el('span', categories[log.category], 'library-caption'),
          el('strong', log.title),
          el(
            'small',
            [
              log.actorName || (log.actorId ? 'Responsável ' + log.actorId : 'Responsável não informado'),
              log.targetName || log.targetId,
            ]
              .filter(Boolean)
              .join(' → '),
          ),
        );
        b.append(mark, body, time, el('span', '↗', 'logs-open'));
        b.onclick = () => details(row);
        timeline.append(b);
      }
      if (!items.length)
        timeline.append(
          el(
            'p',
            result.enabled
              ? 'Nenhum evento corresponde ao filtro. Os novos registros aparecerão após ativar o bot atualizado.'
              : 'Ative o monitoramento em Configurar registros. As atividades anteriores não são importadas.',
            'library-empty',
          ),
        );
      status.textContent = `${result.total} registro(s) · página ${page + 1} · conteúdo de mensagens e arquivos protegido`;
      prev.disabled = page === 0;
      next.disabled = (page + 1) * 40 >= result.total;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      timeline.removeAttribute('aria-busy');
    }
  }
  configure.onclick = async () => {
    const d = modal('Configurar logs do servidor');
    try {
      const cfg = demo
        ? {
            enabled: true,
            channelId: '55555555555555555',
            categories: Object.keys(categories),
            viewerRoleIds: [],
            excludedChannelIds: [],
            logBots: false,
            discordAudit: true,
            channels: [{ id: '55555555555555555', type: 0, name: 'logs-dev' }],
            roles: [{ id: '88888888888888888', name: 'Equipe técnica' }],
            capabilities: { messageEvents: true, memberEvents: true },
          }
        : await api(`${base}/settings`);
      const form = el('form', null, 'library-form');
      d.content.append(form);
      const check = (label, checked) => {
        const input = el('input');
        input.type = 'checkbox';
        input.checked = checked;
        const wrap = el('label', label, 'library-check');
        wrap.prepend(input);
        form.append(wrap);
        return input;
      };
      const enabled = check('Ativar monitoramento e histórico na web', cfg.enabled);
      const channel = field(form, 'Canal de logs no Discord · opcional', el('select'));
      channel.append(new Option('Salvar somente no painel', ''));
      for (const c of cfg.channels.filter((c) => c.type === 0))
        channel.append(new Option('# ' + c.name, c.id));
      channel.value = cfg.channelId;
      form.append(
        el(
          'p',
          'Escolha um canal privado da equipe. Os eventos não incluem conteúdo de mensagens, arquivos ou argumentos dos comandos.',
          'notice',
        ),
      );
      const group = el('fieldset', null, 'logs-category-grid');
      group.append(el('legend', 'O que registrar'));
      form.append(group);
      const toggles = {};
      for (const [value, label] of Object.entries(categories)) {
        const input = el('input');
        input.type = 'checkbox';
        input.checked = cfg.categories.includes(value);
        const wrap = el('label', label, 'library-check');
        wrap.prepend(input);
        group.append(wrap);
        toggles[value] = input;
      }
      const roles = field(form, 'Cargos que podem consultar os logs na web', el('select'));
      roles.multiple = true;
      roles.size = 5;
      for (const r of cfg.roles) {
        const o = new Option(r.name, r.id);
        o.selected = cfg.viewerRoleIds.includes(r.id);
        roles.append(o);
      }
      form.append(
        el(
          'p',
          'Administradores e gestores já têm acesso. Os cargos selecionados poderão ver todo o histórico, inclusive referências de canais restritos.',
          'library-caption',
        ),
      );
      const excluded = field(form, 'Canais ignorados', el('select'));
      excluded.multiple = true;
      excluded.size = 5;
      for (const c of cfg.channels) {
        const o = new Option('# ' + c.name, c.id);
        o.selected = cfg.excludedChannelIds.includes(c.id);
        excluded.append(o);
      }
      const audit = check('Usar auditoria nativa para identificar responsáveis', cfg.discordAudit),
        bots = check('Incluir ações de outros bots', cfg.logBots);
      form.append(
        el(
          'p',
          'Auditoria nativa exige “Ver registro de auditoria” no Discord. Sem essa permissão, o bot registra mudanças observadas e informa quando não souber quem as fez.',
          'library-caption',
        ),
      );
      if (!cfg.capabilities.messageEvents || !cfg.capabilities.memberEvents)
        form.append(
          el(
            'p',
            'Alguns eventos estão indisponíveis no ambiente: ative ENABLE_MESSAGE_CONTENT e/ou ENABLE_MEMBER_EVENTS e os intents correspondentes no portal do Discord. Calls usam o intent de voz do bot.',
            'notice',
          ),
        );
      const submit = el('button', 'Salvar monitoramento', 'button accent');
      submit.type = 'submit';
      form.append(submit);
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (demo) return toast('Demonstração somente para leitura.');
        submit.disabled = true;
        try {
          await api(`${base}/settings`, {
            method: 'PATCH',
            body: JSON.stringify({
              enabled: enabled.checked,
              channelId: channel.value,
              categories: Object.keys(toggles).filter((k) => toggles[k].checked),
              viewerRoleIds: [...roles.selectedOptions].map((o) => o.value),
              excludedChannelIds: [...excluded.selectedOptions].map((o) => o.value),
              discordAudit: audit.checked,
              logBots: bots.checked,
            }),
          });
          d.close();
          toast('Monitoramento salvo.');
          await load();
        } catch (error) {
          d.error.textContent = error.message;
        } finally {
          submit.disabled = false;
        }
      };
    } catch (error) {
      d.error.textContent = error.message;
    }
  };
  toolbar.onsubmit = (e) => {
    e.preventDefault();
    page = 0;
    void load();
  };
  prev.onclick = () => {
    page--;
    void load();
  };
  next.onclick = () => {
    page++;
    void load();
  };
  refresh.onclick = () => void load();
  exportButton.onclick = () => {
    const quote = (v) =>
      '"' +
      String(v ?? '')
        .replace(/^(?:[\s\u0000-\u001f]*[=+@\-]|[\t\r\n])/, "'$&")
        .replaceAll('"', '""') +
      '"';
    const content = [
      ['Data', 'Categoria', 'Evento', 'Responsável', 'Alvo', 'Origem'],
      ...items.map((r) => [
        r.createdAt,
        categories[r.data.category],
        r.data.title,
        r.data.actorName || r.data.actorId || 'Não informado',
        r.data.targetName || r.data.targetId,
        r.data.source,
      ]),
    ]
      .map((row) => row.map(quote).join(';'))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8' }));
    const a = el('a');
    a.href = url;
    a.download = 'tokenbypass-logs.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  await load();
}
