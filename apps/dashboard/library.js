import { showLibraryEditor, libraryMarkdown } from './library-editor.js';
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const labels = {
  prompt: 'Prompt',
  snippet: 'Snippet',
  guide: 'Guia',
  app: 'Aplicativo',
  release: 'Versão / atualização',
  tutorial: 'Tutorial',
  resource: 'Recurso',
  announcement: 'Aviso',
  other: 'Texto',
};
const demoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const demoPost = {
  key: demoId,
  userId: 'Scott',
  createdAt: new Date().toISOString(),
  canEdit: false,
  data: {
    title: 'Como publicar na biblioteca',
    category: 'guide',
    tags: ['comece-aqui', 'txt'],
    revision: 1,
    source: 'discord',
    format: 'md',
    preview: 'Importe Markdown, prepare fotos e publique no Discord sem perder o arquivo completo.',
    body: '# Publicações da comunidade\n\nUm lugar para organizar prompts, guias e snippets com o arquivo completo.\n\n## Prepare sua publicação\n\n- Importe arquivos .txt ou .md.\n- Adicione até duas fotos.\n- Confira a prévia antes de publicar pelo bot.\n\n## Encontre sem sair da conversa\n\nQuando alguém perguntar “onde tem jailbreak?”, o bot indica o canal configurado e os comandos de busca.',
  },
};

export async function renderLibrary(root, { api, guildId, demo, toast }) {
  root.replaceChildren();
  root.classList.add('library-hub');
  const base = `/api/guilds/${guildId}/library`;
  let page = 0,
    saved = false,
    request = 0;
  let openedId = '',
    openedDelivery = '',
    pollTicks = 0;
  const intro = el('section', null, 'library-intro');
  const introCopy = el('div');
  introCopy.append(
    el('p', 'Biblioteca da comunidade', 'library-caption'),
    el('h2', 'Do arquivo para a conversa.'),
    el('p', 'Importe textos, prepare sua publicação e compartilhe pelo bot. Tudo continua organizado aqui.'),
  );
  const introNote = el('div', null, 'library-intro-note');
  introNote.append(
    el('span', 'TXT + MD', 'library-file-mark'),
    el('span', 'Texto completo. Fotos opcionais.'),
  );
  intro.append(introCopy, introNote);
  root.append(intro);
  const toolbar = el('div', null, 'library-toolbar');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Pesquisar título ou tag…';
  search.setAttribute('aria-label', 'Pesquisar publicações');
  const searchButton = el('button', 'Pesquisar', 'button ghost');
  const savedButton = el('button', 'Meus salvos', 'button ghost');
  savedButton.setAttribute('aria-pressed', 'false');
  const create = el('button', '+ Nova publicação', 'button accent');
  const configure = el('button', 'Canal e automações', 'button ghost');
  const categoryFilter = el('select');
  categoryFilter.setAttribute('aria-label', 'Filtrar categoria');
  categoryFilter.append(new Option('Todas as categorias', ''));
  for (const [value, label] of Object.entries(labels)) categoryFilter.append(new Option(label, value));
  toolbar.append(search, searchButton, categoryFilter, savedButton, configure, create);
  const status = el('p', '', 'library-status');
  status.setAttribute('role', 'status');
  const layout = el('div', null, 'library-layout');
  const catalog = el('section', null, 'library-catalog');
  catalog.setAttribute('aria-label', 'Publicações');
  const list = el('div', null, 'library-list');
  const pager = el('div', null, 'library-pager');
  const prev = el('button', 'Anterior', 'button ghost'),
    next = el('button', 'Próxima', 'button ghost');
  pager.append(prev, next);
  catalog.append(list, pager);
  const reader = el('article', null, 'library-reader');
  reader.append(
    el('div', 'Escolha uma publicação', 'library-empty'),
    el('p', 'O texto completo aparece aqui. Prompts, snippets e guias ficam organizados por autor e tags.'),
  );
  layout.append(catalog, reader);
  root.append(toolbar, status, layout);
  const deliveryLabel = {
    QUEUED: 'Na fila',
    SENDING: 'Enviando',
    SENT: 'No Discord',
    FAILED: 'Envio pendente',
  };
  let polling;
  async function librarySettings() {
    if (demo)
      return {
        channelId: '',
        categoryChannels: {},
        channels: [
          { id: '55555555555555555', name: 'jailbreaks', type: 0 },
          { id: '66666666666666666', name: 'aplicativos', type: 0 },
          { id: '77777777777777777', name: 'atualizacoes', type: 0 },
        ],
        roles: [],
        enabled: true,
        canConfigure: false,
        helperEnabled: true,
        autoPublishCaptured: true,
        helperCooldownSeconds: 90,
        captureAvailable: true,
      };
    return api(`${base}/settings`);
  }
  const fail = (error) => {
    status.textContent = error.message;
    status.classList.add('is-error');
  };
  async function open(id) {
    const ticket = ++request;
    reader.setAttribute('aria-busy', 'true');
    try {
      const post = demo ? demoPost : await api(`${base}/${id}`);
      if (ticket !== request || !root.isConnected) return;
      openedId = post.key;
      openedDelivery = JSON.stringify([post.delivery?.status, post.delivery?.revision]);
      reader.replaceChildren();
      for (const b of list.children) b.classList.toggle('selected', b.dataset.id === id);
      const meta = el('div', null, 'library-meta');
      for (const value of [
        post.data.project,
        post.data.version && `v${post.data.version}`,
        post.data.platform,
      ])
        if (value) meta.append(el('span', value, 'subtle-chip'));
      meta.append(
        el('span', labels[post.data.category], 'subtle-chip'),
        el(
          'span',
          `Revisão ${post.data.revision} · ${post.data.source === 'discord' ? 'Discord' : 'Painel'}`,
        ),
      );
      const heading = el('h2', post.data.title),
        author = el(
          'p',
          `Por ${post.authorName || post.userId} · ${new Date(post.createdAt).toLocaleDateString('pt-BR')}`,
        );
      const tags = el('div', null, 'library-tags');
      for (const tag of post.data.tags) {
        const b = el('button', `#${tag}`, 'tag-button');
        b.onclick = () => {
          search.value = tag;
          page = 0;
          void load();
        };
        tags.append(b);
      }
      const delivery = post.delivery;
      const state = el('div', null, 'library-delivery-state');
      state.append(el('span', deliveryLabel[delivery?.status] || 'Na biblioteca', 'library-status-chip'));
      if (delivery?.url) {
        const link = el('a', 'Abrir no Discord ↗', 'library-discord-link');
        link.href = delivery.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        state.append(link);
      }
      if (delivery?.status === 'FAILED')
        state.append(
          el(
            'p',
            'O envio não foi concluído. Confira as permissões do bot no canal e tente novamente.',
            'library-caption',
          ),
        );
      const gallery = el('div', null, 'library-photo-grid');
      for (let index = 0; index < (post.data.images?.length ?? 0); index++) {
        const img = el('img');
        img.src = `${base}/${post.key}/images/${index}`;
        img.alt = `Foto ${index + 1} de ${post.data.title}`;
        img.loading = 'lazy';
        gallery.append(img);
      }
      const actions = el('div', null, 'library-actions');
      if (post.data.url) {
        const link = el('a', 'Abrir recurso ↗', 'button ghost');
        link.href = post.data.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        actions.append(link);
      }
      const copy = el('button', 'Copiar texto', 'button ghost');
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(post.data.body);
          toast('Texto completo copiado.');
        } catch {
          toast('Não foi possível copiar. Use Baixar TXT.');
        }
      };
      const download = el('button', `Baixar ${(post.data.format ?? 'txt').toUpperCase()}`, 'button ghost');
      download.onclick = () => {
        const url = URL.createObjectURL(new Blob([post.data.body], { type: 'text/plain;charset=utf-8' }));
        const a = el('a');
        a.href = url;
        a.download = `publicacao-${post.key}.${post.data.format ?? 'txt'}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      const save = el('button', 'Salvar / remover dos salvos', 'button ghost');
      save.onclick = async () => {
        if (demo) return toast('Demonstração somente para leitura.');
        save.disabled = true;
        try {
          const result = await api(`${base}/${post.key}/save`, { method: 'POST', body: '{}' });
          toast(result.saved ? 'Salvo na sua coleção.' : 'Removido dos salvos.');
          await load();
        } catch (error) {
          fail(error);
        } finally {
          save.disabled = false;
        }
      };
      actions.append(copy, download, save);
      if (post.canEdit) {
        const publish = el(
          'button',
          delivery?.status === 'SENT' ? 'Atualizar no Discord' : 'Publicar no Discord',
          'button accent',
        );
        publish.disabled = ['QUEUED', 'SENDING'].includes(delivery?.status);
        publish.onclick = async () => {
          if (demo) return toast('Demonstração somente para leitura.');
          publish.disabled = true;
          try {
            await api(`${base}/${post.key}/publish`, { method: 'POST', body: '{}' });
            await load();
            await open(post.key);
          } catch (error) {
            fail(error);
            publish.disabled = false;
          }
        };
        actions.prepend(publish);
        const edit = el('button', 'Editar', 'button ghost');
        edit.onclick = () => void composer(post).catch(fail);
        const archive = el('button', 'Arquivar', 'button danger');
        archive.onclick = () => {
          const d = dialog('Arquivar publicação');
          d.content.append(
            el(
              'p',
              'O conteúdo continuará no banco e deixará de aparecer na biblioteca. A ação será registrada na auditoria.',
            ),
          );
          const yes = el('button', 'Arquivar publicação', 'button danger');
          d.content.append(yes);
          yes.onclick = async () => {
            yes.disabled = true;
            try {
              await api(`${base}/${post.key}/archive`, { method: 'POST', body: '{}' });
              d.close();
              reader.replaceChildren(el('p', 'Publicação arquivada.'));
              await load();
            } catch (error) {
              yes.disabled = false;
              d.error.textContent = error.message;
            }
          };
        };
        actions.append(edit, archive);
      }
      const text = el('pre', post.data.body, 'library-text');
      text.tabIndex = 0;
      text.setAttribute('aria-label', 'Texto completo da publicação');
      reader.append(meta, heading, author, state, tags, gallery, actions);
      if (post.data.format === 'md') {
        const tabs = el('div', null, 'library-reader-tabs'),
          formatted = el('button', 'Prévia Markdown', 'button ghost'),
          raw = el('button', 'Texto completo', 'button ghost'),
          pane = el('div');
        tabs.setAttribute('role', 'group');
        tabs.setAttribute('aria-label', 'Modo de leitura');
        const show = (pretty) => {
          pane.replaceChildren(pretty ? libraryMarkdown(post.data.body) : text);
          formatted.setAttribute('aria-pressed', String(pretty));
          raw.setAttribute('aria-pressed', String(!pretty));
        };
        formatted.onclick = () => show(true);
        raw.onclick = () => show(false);
        tabs.append(formatted, raw);
        reader.append(tabs, pane);
        show(true);
      } else reader.append(text);
    } catch (error) {
      fail(error);
    } finally {
      reader.removeAttribute('aria-busy');
    }
  }
  async function load(fromPoll = false) {
    if (!fromPoll) pollTicks = 0;
    const ticket = ++request;
    status.classList.remove('is-error');
    status.textContent = 'Carregando publicações…';
    list.setAttribute('aria-busy', 'true');
    try {
      const examples = [demoPost].filter(
        (p) =>
          (!categoryFilter.value || p.data.category === categoryFilter.value) &&
          `${p.data.title} ${p.data.tags.join(' ')}`.toLowerCase().includes(search.value.toLowerCase()) &&
          (!saved || p.saved),
      );
      const result = demo
        ? { items: examples, total: examples.length }
        : await api(
            `${base}?${new URLSearchParams({ q: search.value, saved: String(saved), page: String(page), ...(categoryFilter.value ? { category: categoryFilter.value } : {}) })}`,
          );
      if (ticket !== request || !root.isConnected) return;
      list.replaceChildren();
      status.textContent = `${result.total} ${result.total === 1 ? 'publicação' : 'publicações'}${saved ? ' salvas' : ''} · textos completos, sem cortes`;
      for (const post of result.items) {
        const b = el('button', null, 'library-item');
        b.dataset.id = post.key;
        const flags = el('div', null, 'library-item-flags');
        flags.append(
          el('span', (post.data.format ?? 'txt').toUpperCase(), 'library-format-chip'),
          el('span', deliveryLabel[post.delivery?.status] || 'Biblioteca', 'library-caption'),
        );
        if (post.data.images?.length)
          flags.append(el('span', `${post.data.images.length} foto(s)`, 'library-caption'));
        b.append(flags);
        b.append(
          el('span', labels[post.data.category], 'library-kind'),
          el('strong', post.data.title),
          el('span', post.data.preview, 'library-preview'),
          el(
            'small',
            `${post.saved ? 'Salvo · ' : ''}${post.authorName || post.userId} · ${new Date(post.createdAt).toLocaleDateString('pt-BR')}`,
          ),
        );
        b.onclick = () => void open(post.key);
        list.append(b);
      }
      if (!result.items.length)
        list.append(
          el('p', 'Nenhum texto encontrado. Publique o primeiro ou tente outra busca.', 'library-empty'),
        );
      prev.disabled = page === 0;
      next.disabled = (page + 1) * 20 >= result.total;
      clearInterval(polling);
      if (result.items.some((p) => ['QUEUED', 'SENDING'].includes(p.delivery?.status))) {
        polling = setInterval(() => {
          if (!list.isConnected || ++pollTicks > 30) {
            clearInterval(polling);
            return;
          }
          if (!document.hidden) void load(true);
        }, 8000);
      }
      const active = result.items.find((p) => p.key === openedId);
      if (
        fromPoll &&
        active &&
        JSON.stringify([active.delivery?.status, active.delivery?.revision]) !== openedDelivery
      )
        await open(openedId);
    } catch (error) {
      fail(error);
    } finally {
      list.removeAttribute('aria-busy');
    }
  }
  function dialog(title) {
    const node = el('dialog', null, 'library-dialog'),
      content = el('div', null, 'library-dialog-content'),
      error = el('p', '', 'library-status is-error');
    error.setAttribute('role', 'alert');
    const closeButton = el('button', 'Fechar', 'button ghost');
    const close = () => {
      node.close();
      node.remove();
      create.focus();
    };
    closeButton.onclick = close;
    node.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    const head = el('div', null, 'library-dialog-head');
    const heading = el('h2', title);
    heading.id = `library-dialog-${crypto.randomUUID()}`;
    node.setAttribute('aria-labelledby', heading.id);
    head.append(heading, closeButton);
    node.append(head, content, error);
    root.append(node);
    node.showModal();
    return { content, error, close };
  }
  function field(parent, label, control) {
    const wrap = el('label', label);
    wrap.append(control);
    parent.append(wrap);
    return control;
  }
  async function composer(post) {
    const settings = await librarySettings();
    await showLibraryEditor({
      post,
      root,
      base,
      api,
      demo,
      toast,
      dialog,
      settings,
      onSaved: async (id) => {
        await load();
        await open(id);
      },
    });
  }
  configure.onclick = async () => {
    const d = dialog('Canal, captura e respostas automáticas');
    try {
      const s = await librarySettings();
      const form = el('form', null, 'library-form');
      d.content.append(form);
      const enabled = field(form, 'Capturar automaticamente no canal', el('input'));
      enabled.type = 'checkbox';
      enabled.checked = s.enabled;
      const channel = field(form, 'Canal de publicações', el('select'));
      channel.append(new Option('Escolha um canal', ''));
      for (const c of s.channels.filter((c) => c.type === 0)) channel.append(new Option(`# ${c.name}`, c.id));
      channel.value = s.channelId ?? '';
      const categoryDestinations = {};
      const categoryGroup = el('details');
      categoryGroup.append(el('summary', 'Canais padrão por tipo de publicação'));
      form.append(categoryGroup);
      categoryGroup.append(
        el(
          'p',
          'Opcional. O autor pode escolher o destino no editor. O canal acima continua sendo usado para captura e respostas automáticas.',
          'library-caption',
        ),
      );
      for (const [key, label] of Object.entries(labels)) {
        const select = field(categoryGroup, label, el('select'));
        select.append(new Option('Usar canal geral / escolher no editor', ''));
        for (const c of s.channels.filter((c) => c.type === 0))
          select.append(new Option('# ' + c.name, c.id));
        select.value = s.categoryChannels?.[key] ?? '';
        categoryDestinations[key] = select;
      }

      const automatic = field(form, 'Republicar capturas pelo bot, com arquivo e fotos', el('input'));
      automatic.type = 'checkbox';
      automatic.checked = s.autoPublishCaptured;
      const helper = field(form, 'Indicar o canal quando alguém perguntar por jailbreaks', el('input'));
      helper.type = 'checkbox';
      helper.checked = s.helperEnabled;
      for (const n of [enabled, automatic, helper]) {
        n.parentElement.classList.add('library-check');
        n.parentElement.prepend(n);
      }
      const cooldown = field(form, 'Intervalo entre respostas automáticas, em segundos', el('input'));
      cooldown.type = 'number';
      cooldown.min = 30;
      cooldown.max = 3600;
      cooldown.value = s.helperCooldownSeconds ?? 90;
      const helperChannels = field(
        form,
        'Responder somente nestes canais · vazio permite todos',
        el('select'),
      );
      helperChannels.multiple = true;
      helperChannels.size = 5;
      for (const c of s.channels.filter((c) => c.type === 0)) {
        const option = new Option(`# ${c.name}`, c.id);
        option.selected = (s.helperChannelIds ?? []).includes(c.id);
        helperChannels.append(option);
      }
      form.append(
        el(
          'p',
          'Reconhece perguntas como “onde tem jailbreak?” e “kd o jailbreak?”. O bot respeita o acesso ao canal e o intervalo configurado.',
          'library-caption',
        ),
      );
      const roleSelect = (label, selected) => {
        const n = field(form, label, el('select'));
        n.multiple = true;
        n.size = 6;
        for (const r of s.roles) {
          const option = new Option(r.name, r.id);
          option.selected = (selected ?? []).includes(r.id);
          n.append(option);
        }
        return n;
      };
      const publishers = roleSelect('Cargos que podem publicar · vazio libera membros', s.publisherRoleIds);
      const moderators = roleSelect('Cargos que podem editar e arquivar qualquer texto', s.moderatorRoleIds);
      form.append(
        el(
          'p',
          'Administradores moderam a biblioteca. Autores podem editar e arquivar seus próprios textos. A captura inclui a mensagem, TXT/MD e até duas fotos. Ative a republicação para o bot enviar sua própria publicação.',
        ),
      );
      if (!s.captureAvailable)
        form.append(
          el(
            'p',
            'Para capturar mensagens, ative ENABLE_MESSAGE_CONTENT=true no ambiente e Message Content Intent no Discord.',
            'notice',
          ),
        );
      const submit = el('button', 'Salvar configurações', 'button accent');
      submit.type = 'submit';
      submit.disabled = !s.canConfigure;
      form.append(submit);
      form.onsubmit = async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          await api(`${base}/settings`, {
            method: 'PATCH',
            body: JSON.stringify({
              enabled: enabled.checked,
              channelId: channel.value,
              categoryChannels: Object.fromEntries(
                Object.entries(categoryDestinations)
                  .map(([k, v]) => [k, v.value])
                  .filter(([, v]) => v),
              ),
              publisherRoleIds: [...publishers.selectedOptions].map((o) => o.value),
              moderatorRoleIds: [...moderators.selectedOptions].map((o) => o.value),
              autoPublishCaptured: automatic.checked,
              helperEnabled: helper.checked,
              helperChannelIds: [...helperChannels.selectedOptions].map((o) => o.value),
              helperCooldownSeconds: Number(cooldown.value),
            }),
          });
          d.close();
          toast('Canal e permissões salvos.');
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
  create.onclick = () => void composer().catch(fail);
  categoryFilter.onchange = () => {
    page = 0;
    void load();
  };
  searchButton.onclick = () => {
    page = 0;
    void load();
  };
  search.onkeydown = (e) => {
    if (e.key === 'Enter') {
      page = 0;
      void load();
    }
  };
  savedButton.onclick = () => {
    saved = !saved;
    savedButton.setAttribute('aria-pressed', String(saved));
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
  await load();
}
