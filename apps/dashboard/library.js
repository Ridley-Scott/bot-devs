const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const labels = { prompt: 'Prompt', snippet: 'Snippet', guide: 'Guia', other: 'Texto' };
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
    preview: 'Um espaço para guardar o conhecimento da comunidade.',
    body: 'Um espaço para guardar o conhecimento da comunidade.\n\n1. Escolha o canal de captura nas configurações.\n2. Envie uma mensagem com um ou mais anexos .txt.\n3. Consulte, pesquise e salve o texto completo aqui.\n\nVocê também pode escrever e importar TXT pelo painel. O conteúdo é exibido como texto, nunca executado.',
  },
};

export async function renderLibrary(root, { api, guildId, demo, toast }) {
  root.replaceChildren();
  const base = `/api/guilds/${guildId}/library`;
  let page = 0,
    saved = false,
    request = 0;
  const toolbar = el('div', null, 'library-toolbar');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Pesquisar título ou tag…';
  search.setAttribute('aria-label', 'Pesquisar publicações');
  const searchButton = el('button', 'Pesquisar', 'button ghost');
  const savedButton = el('button', 'Meus salvos', 'button ghost');
  savedButton.setAttribute('aria-pressed', 'false');
  const create = el('button', '+ Publicar texto', 'button accent');
  const configure = el('button', 'Canal e permissões', 'button ghost');
  toolbar.append(search, searchButton, savedButton, configure, create);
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
      reader.replaceChildren();
      for (const b of list.children) b.classList.toggle('selected', b.dataset.id === id);
      const meta = el('div', null, 'library-meta');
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
      const actions = el('div', null, 'library-actions');
      const copy = el('button', 'Copiar texto', 'button ghost');
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(post.data.body);
          toast('Texto completo copiado.');
        } catch {
          toast('Não foi possível copiar. Use Baixar TXT.');
        }
      };
      const download = el('button', 'Baixar TXT', 'button ghost');
      download.onclick = () => {
        const url = URL.createObjectURL(new Blob([post.data.body], { type: 'text/plain;charset=utf-8' }));
        const a = el('a');
        a.href = url;
        a.download = `publicacao-${post.key}.txt`;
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
        const edit = el('button', 'Editar', 'button ghost');
        edit.onclick = () => composer(post);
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
      reader.append(meta, heading, author, tags, actions, text);
    } catch (error) {
      fail(error);
    } finally {
      reader.removeAttribute('aria-busy');
    }
  }
  async function load() {
    const ticket = ++request;
    status.classList.remove('is-error');
    status.textContent = 'Carregando publicações…';
    list.setAttribute('aria-busy', 'true');
    try {
      const result = demo
        ? { items: [demoPost], total: 1 }
        : await api(
            `${base}?${new URLSearchParams({ q: search.value, saved: String(saved), page: String(page) })}`,
          );
      if (ticket !== request || !root.isConnected) return;
      list.replaceChildren();
      status.textContent = `${result.total} ${result.total === 1 ? 'publicação' : 'publicações'}${saved ? ' salvas' : ''} · textos completos, sem cortes`;
      for (const post of result.items) {
        const b = el('button', null, 'library-item');
        b.dataset.id = post.key;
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
    head.append(el('h2', title), closeButton);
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
  function composer(post) {
    const d = dialog(post ? 'Editar publicação' : 'Novo texto para a comunidade'),
      form = el('form', null, 'library-form');
    d.content.append(form);
    const title = field(form, 'Título', el('input'));
    title.required = true;
    title.minLength = 3;
    title.maxLength = 120;
    title.value = post?.data.title ?? '';
    const category = field(form, 'Categoria', el('select'));
    for (const [value, name] of Object.entries(labels)) category.append(new Option(name, value));
    category.value = post?.data.category ?? 'prompt';
    const tags = field(form, 'Tags, separadas por vírgula', el('input'));
    tags.value = post?.data.tags.join(', ') ?? '';
    const files = field(form, 'Importar TXT · até 4 arquivos de 256 KiB', el('input'));
    files.type = 'file';
    files.accept = '.txt,text/plain';
    files.multiple = true;
    const body = field(form, 'Conteúdo completo', el('textarea'));
    body.rows = 16;
    body.required = true;
    body.maxLength = 1_000_000;
    body.value = post?.data.body ?? '';
    files.onchange = async () => {
      try {
        const chosen = [...files.files];
        if (chosen.length > 4 || chosen.some((f) => f.size > 262144 || !/\.txt$/i.test(f.name)))
          throw Error('Escolha até 4 TXT, cada um com no máximo 256 KiB.');
        const texts = [];
        for (const file of chosen) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const text = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : 'utf-8', {
            fatal: true,
          }).decode(bytes);
          if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
            throw Error('Envie somente texto, sem dados binários.');
          texts.push(`--- ${file.name} ---\n${text}`);
        }
        body.value = [body.value, ...texts].filter(Boolean).join('\n\n');
        d.error.textContent = '';
      } catch (error) {
        d.error.textContent = error.message;
      }
    };
    const submit = el('button', post ? 'Salvar alterações' : 'Publicar texto', 'button accent');
    submit.type = 'submit';
    form.append(submit);
    const requestId = crypto.randomUUID();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (demo) return toast('Demonstração somente para leitura.');
      submit.disabled = true;
      try {
        if (new TextEncoder().encode(body.value).byteLength > 1_000_000)
          throw Error('O conteúdo excede 1 MB. Divida em mais publicações.');
        const draft = {
          title: title.value,
          body: body.value,
          category: category.value,
          tags: tags.value
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        };
        const result = await api(post ? `${base}/${post.key}` : base, {
          method: post ? 'PATCH' : 'POST',
          body: JSON.stringify(post ? draft : { requestId, draft }),
        });
        d.close();
        toast(post ? 'Publicação atualizada.' : 'Texto publicado.');
        await load();
        await open(result.key);
      } catch (error) {
        d.error.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    };
  }
  configure.onclick = async () => {
    const d = dialog('Captura do Discord e permissões');
    try {
      const s = demo
        ? { channels: [], roles: [], enabled: false, canConfigure: false }
        : await api(`${base}/settings`);
      const form = el('form', null, 'library-form');
      d.content.append(form);
      const enabled = field(form, 'Capturar automaticamente no canal', el('input'));
      enabled.type = 'checkbox';
      enabled.checked = s.enabled;
      const channel = field(form, 'Canal de publicações', el('select'));
      channel.append(new Option('Escolha um canal', ''));
      for (const c of s.channels.filter((c) => c.type === 0)) channel.append(new Option(`# ${c.name}`, c.id));
      channel.value = s.channelId ?? '';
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
          'Administradores moderam a biblioteca. Autores podem editar e arquivar seus próprios textos. A captura inclui a mensagem e todos os TXT aceitos, sem executar conteúdo.',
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
              publisherRoleIds: [...publishers.selectedOptions].map((o) => o.value),
              moderatorRoleIds: [...moderators.selectedOptions].map((o) => o.value),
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
  create.onclick = () => composer();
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
