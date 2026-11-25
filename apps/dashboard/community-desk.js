const eventTypes = {
  WORKSHOP: 'Workshop',
  CODE_SPRINT: 'Sprint de código',
  BUG_HUNT: 'Caça a bugs',
  TOURNAMENT: 'Torneio',
  QUIZ: 'Quiz',
  GIVEAWAY: 'Sorteio',
};
const statuses = {
  SCHEDULED: 'Inscrições abertas',
  ACTIVE: 'Em andamento',
  CLOSED: 'Encerrado',
  CANCELLED: 'Cancelado',
};
const channelsDemo = [
  { id: '11400000000000001', name: 'anúncios' },
  { id: '11400000000000002', name: 'eventos' },
];
const loads = new WeakMap();
function beginLoad(root, text) {
  const generation = Symbol();
  loads.set(root, generation);
  root.replaceChildren(node('p', text));
  return () => loads.get(root) === generation;
}
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const asDate = (value) => (value ? dateFormat.format(new Date(value)) : '—');
const isoLocal = (value) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(label, handler, style = 'ghost') {
  const element = node('button', label, 'button ' + style);
  element.type = 'button';
  element.onclick = handler;
  return element;
}
function link(label, url) {
  const element = node('a', label, 'desk-link');
  element.href = url;
  element.target = '_blank';
  element.rel = 'noopener noreferrer';
  return element;
}
function field(parent, label, name, attributes = {}) {
  const wrap = node('label', label, 'desk-field');
  const { type = 'text', hint, choices, ...props } = attributes;
  const control = node(choices ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  control.name = name;
  if (control.tagName === 'INPUT') control.type = type;
  Object.assign(control, props);
  if (choices) control.append(...choices.map(([key, text]) => new Option(text, key)));
  wrap.append(control);
  if (hint) wrap.append(node('small', hint));
  parent.append(wrap);
  return control;
}
function channelChoices(channels) {
  return [['', 'Selecione um canal'], ...channels.map((channel) => [channel.id, '#' + channel.name])];
}
function panel(title, description) {
  const container = node('div', '', 'panel desk-panel');
  container.append(node('h2', title));
  if (description) container.append(node('p', description, 'desk-muted'));
  return container;
}
function feedback() {
  const element = node('p', '', 'desk-feedback');
  element.setAttribute('role', 'status');
  return element;
}
function submitButton(text) {
  const element = button(text, null, 'accent');
  element.type = 'submit';
  return element;
}
function preview(title, description, children) {
  const card = node('div', '', 'desk-preview-card');
  card.append(node('h3', title), node('p', description, 'desk-preview-body'), ...children);
  return card;
}
function post(api, path, data, headers) {
  return api(path, { method: 'POST', headers, body: JSON.stringify(data) });
}
function discordLink(guildId, channelId, messageId) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export async function renderAnnouncements(root, { api, guildId, demo, toast, fileData }) {
  const current = beginLoad(root, 'Carregando canais e histórico…');
  const path = `/api/guilds/${guildId}/messages`;
  try {
    const { channels, messages } = demo ? { channels: channelsDemo, messages: [] } : await api(path);
    if (!current()) return;
    const editor = panel('Novo anúncio', 'Escolha o canal e confira o cartão antes de publicar.');
    const form = node('form', '', 'desk-form');
    const row = node('div', '', 'desk-fields');
    const channel = field(row, 'Canal do Discord', 'channelId', {
      choices: channelChoices(channels),
      required: true,
    });
    const template = field(row, 'Começar com um modelo', 'template', {
      choices: [
        ['', 'Em branco'],
        ['update', 'Atualização do projeto'],
        ['release', 'Novo lançamento'],
        ['maintenance', 'Manutenção'],
      ],
    });
    form.append(row);
    const title = field(form, 'Título', 'title', {
      maxLength: 256,
      placeholder: 'Ex.: Atualização da comunidade',
    });
    const description = field(form, 'Texto do cartão', 'description', {
      type: 'textarea',
      rows: 5,
      maxLength: 4096,
      hint: 'O Discord aceita formatação Markdown.',
    });
    const details = node('details', '', 'desk-details');
    details.append(node('summary', 'Imagem, cor e botão'));
    const extras = node('div', '', 'desk-fields');
    const color = field(extras, 'Cor do cartão', 'color', { type: 'color', value: '#7edec7' });
    const image = field(extras, 'Imagem via URL HTTPS', 'image', { type: 'url', maxLength: 1500 });
    const buttonText = field(extras, 'Texto do botão', 'buttonLabel', {
      maxLength: 80,
      placeholder: 'Ex.: Ver novidades',
    });
    const buttonUrl = field(extras, 'Endereço do botão', 'buttonUrl', {
      type: 'url',
      maxLength: 1500,
      placeholder: 'https://…',
    });
    const images = field(details, 'Imagens do computador', 'images', {
      type: 'file',
      multiple: true,
      accept: 'image/png,image/jpeg,image/gif,image/webp',
      hint: 'Até 5 imagens, somando 8 MB. A primeira vai dentro do cartão quando nenhuma URL for informada.',
    });
    details.insertBefore(extras, images.parentElement);
    form.append(details);
    const content = field(form, 'Mensagem acima do cartão (opcional)', 'content', {
      type: 'textarea',
      rows: 2,
      maxLength: 2000,
    });
    const status = feedback(),
      submit = submitButton('Publicar anúncio');
    form.append(submit, status);
    editor.append(form);
    const sample = panel('Prévia do Discord');
    const live = node('div', '', 'desk-preview');
    sample.append(live);
    const layout = node('div', '', 'desk-layout');
    layout.append(editor, sample);
    const history = panel('Seus anúncios recentes');
    const entries = node('div', '', 'desk-list');
    history.append(entries);
    root.replaceChildren(layout, history);
    const templates = {
      update: ['Atualização do projeto', '**O que mudou**\n- \n\n**Próximos passos**\n- '],
      release: ['Novo lançamento', '**Novidades desta versão**\n- \n\n**Onde encontrar**\n- '],
      maintenance: [
        'Manutenção programada',
        '**Quando**\n\n**O que será afetado**\n\n**Previsão de retorno**',
      ],
    };
    function renderHistory(records) {
      entries.replaceChildren(
        ...records.map((record) => {
          const item = node('div', '', 'desk-list-item');
          const heading = node('div');
          heading.append(
            node('strong', record.title || 'Mensagem publicada'),
            node(
              'small',
              `#${channels.find((c) => c.id === record.channelId)?.name ?? 'canal'} · ${asDate(record.createdAt)}`,
            ),
          );
          item.append(
            heading,
            link('Abrir no Discord ↗', discordLink(guildId, record.channelId, record.messageId)),
          );
          return item;
        }),
      );
      if (!records.length)
        entries.append(node('p', 'Seus anúncios publicados aparecerão aqui.', 'desk-muted'));
    }
    renderHistory(messages);
    let picture, fileSelected;
    function repaint() {
      const imageFile = images.files[0];
      if (fileSelected !== imageFile) {
        if (picture) URL.revokeObjectURL(picture.src);
        fileSelected = imageFile;
        picture = imageFile ? node('img') : null;
        if (picture) {
          picture.alt = 'Imagem do anúncio';
          const objectUrl = URL.createObjectURL(imageFile);
          picture.addEventListener('load', () => URL.revokeObjectURL(objectUrl), { once: true });
          picture.src = objectUrl;
        }
      }
      const label = channel.selectedOptions[0]?.textContent;
      const children = [];
      if (image.value) children.push(node('p', 'Imagem externa', 'desk-media-placeholder'));
      else if (picture) children.push(picture);
      if (buttonText.value && buttonUrl.value)
        children.push(node('span', buttonText.value + ' ↗', 'desk-preview-control'));
      const card = preview(
        title.value || 'Título do anúncio',
        description.value || 'O texto do anúncio aparece aqui.',
        children,
      );
      card.style.borderInlineStartColor = color.value;
      live.replaceChildren(node('p', channel.value ? label : 'Canal ainda não selecionado', 'desk-muted'));
      if (content.value) live.append(node('p', content.value, 'desk-preview-body'));
      live.append(card);
    }
    template.onchange = () => {
      const values = templates[template.value];
      if (values) {
        if (!title.value) title.value = values[0];
        if (!description.value) description.value = values[1];
      }
      repaint();
    };
    let requestId = crypto.randomUUID();
    form.oninput = () => {
      requestId = crypto.randomUUID();
      repaint();
    };
    form.onchange = repaint;
    repaint();
    if (!channels.length) {
      status.textContent = 'Atualize as permissões do Discord para ver canais disponíveis.';
      submit.disabled = true;
    }
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (demo) return toast('Demonstração. Entre no painel para publicar.');
      submit.disabled = true;
      const key = requestId;
      status.textContent = 'Publicando no Discord…';
      try {
        const files = [...images.files];
        if (files.length > 5 || files.reduce((size, file) => size + file.size, 0) > 8 * 1024 * 1024)
          throw Error('Selecione até 5 imagens, somando no máximo 8 MB.');
        if (Boolean(buttonText.value.trim()) !== Boolean(buttonUrl.value))
          throw Error('Informe o texto e o endereço do botão.');
        if ([image.value, buttonUrl.value].some((value) => value && !value.startsWith('https://')))
          throw Error('Use endereços que começam com https://.');
        const result = await post(
          api,
          path,
          {
            channelId: channel.value,
            content: content.value,
            embed:
              title.value || description.value || image.value || files.length
                ? {
                    title: title.value || undefined,
                    description: description.value || undefined,
                    color: color.value,
                    image: image.value || undefined,
                  }
                : undefined,
            images: await Promise.all(
              files.map(async (file, index) => ({
                ...(await fileData(file)),
                name: `anuncio-${index + 1}.${{ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[file.type] ?? 'png'}`,
              })),
            ),
            inlineImage: true,
            button: buttonUrl.value ? { label: buttonText.value, url: buttonUrl.value } : undefined,
            confirm: true,
          },
          { 'idempotency-key': key },
        );
        messages.unshift({
          ...result,
          title: title.value || content.value.slice(0, 100),
          createdAt: new Date().toISOString(),
        });
        renderHistory(messages.slice(0, 25));
        status.replaceChildren(
          document.createTextNode('Anúncio publicado. '),
          link('Ver no Discord ↗', result.url),
        );
        form.reset();
        requestId = crypto.randomUUID();
        repaint();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    };
  } catch (error) {
    if (current()) root.replaceChildren(node('p', error.message, 'desk-muted'));
  }
}

export async function renderEventDesk(root, { api, guildId, demo, toast, mode }) {
  const current = beginLoad(root, 'Carregando inscrições e agenda…');
  const giveaway = mode === 'giveaways';
  const path = `/api/guilds/${guildId}/events`;
  const singular = giveaway ? 'sorteio' : 'evento';
  const demoEvent = {
    id: 'demo',
    name: giveaway ? 'Sorteio da comunidade' : 'Workshop de APIs',
    type: giveaway ? 'GIVEAWAY' : 'WORKSHOP',
    category: 'Comunidade',
    status: 'SCHEDULED',
    startsAt: new Date(Date.now() + 3600000).toISOString(),
    endsAt: new Date(Date.now() + 7200000).toISOString(),
    capacity: 100,
    participants: 16,
    prize: 'Uma assinatura mensal',
    winnerCount: 2,
    questions: [],
    channelId: channelsDemo[1].id,
  };
  const load = () =>
    demo ? Promise.resolve({ channels: channelsDemo, roles: [], events: [demoEvent] }) : api(path);
  try {
    let data = await load();
    if (!current()) return;
    const dashboard = panel(giveaway ? 'Sorteios da comunidade' : 'Agenda da comunidade');
    dashboard.classList.add('desk-agenda');
    const bar = node('div', '', 'desk-actions');
    const create = button(giveaway ? 'Criar sorteio' : 'Criar evento', () => openEditor(), 'accent');
    const filter = field(bar, 'Mostrar', 'filter', {
      choices: [
        ['open', 'Em aberto'],
        ['all', 'Todos'],
        ['CLOSED', 'Encerrados'],
        ['CANCELLED', 'Cancelados'],
      ],
    });
    const count = node('p', '', 'desk-muted');
    bar.append(
      button('Atualizar', async () => {
        try {
          await reload();
        } catch (error) {
          toast(error.message);
        }
      }),
      create,
    );
    const list = node('div', '', 'desk-list');
    dashboard.append(count, bar, list);
    const dialog = node('dialog', '', 'desk-dialog');
    dialog.setAttribute('aria-labelledby', 'event-dialog-title');
    root.replaceChildren(dashboard, dialog);
    function renderList() {
      const relevant = data.events.filter((item) => (item.type === 'GIVEAWAY') === giveaway);
      const open = (item) => ['SCHEDULED', 'ACTIVE'].includes(item.status);
      const shown = relevant
        .filter(
          (item) =>
            filter.value === 'all' || (filter.value === 'open' ? open(item) : item.status === filter.value),
        )
        .sort((left, right) =>
          open(left) !== open(right)
            ? Number(open(right)) - Number(open(left))
            : open(left)
              ? Date.parse(left.startsAt) - Date.parse(right.startsAt)
              : Date.parse(right.endsAt) - Date.parse(left.endsAt),
        );
      count.textContent = `${relevant.filter(open).length} em aberto · ${relevant.length} recentes`;
      list.replaceChildren();
      for (const item of shown) {
        const card = node('article', '', 'desk-event');
        const heading = node('div', '', 'desk-event-heading');
        heading.append(
          node('h3', item.name),
          node('span', statuses[item.status] ?? item.status, 'desk-state'),
        );
        const date = node(
          'p',
          `${eventTypes[item.type] ?? 'Evento'} · ${item.category} · ${asDate(item.startsAt)} → ${asDate(item.endsAt)}`,
          'desk-muted',
        );
        const summary = node(
          'p',
          `${item.participants}/${item.capacity} inscritos${item.prize ? ' · Prêmio: ' + item.prize : ''}`,
        );
        card.append(heading, date, summary);
        if (item.winnerCount && item.status === 'CLOSED')
          card.append(
            node(
              'p',
              item.winners?.length ? 'Ganhadores: ' + item.winners.join(', ') : 'Nenhuma inscrição válida.',
            ),
          );
        if (item.channelId) {
          const publication = item.publication;
          if (publication?.status === 'PUBLISHED')
            card.append(
              link(
                'Abrir publicação no Discord ↗',
                discordLink(guildId, publication.channelId, publication.messageId),
              ),
            );
          else card.append(node('p', publication?.error ?? 'Publicação aguardando envio.', 'desk-muted'));
        }
        const actions = node('div', '', 'desk-actions');
        if (item.status === 'SCHEDULED')
          actions.append(
            button('Editar', () => openEditor(item)),
            button('Iniciar agora', () => perform(item, 'iniciar', 'Iniciar agora')),
          );
        if (open(item))
          actions.append(
            button(item.winnerCount ? 'Sortear agora' : 'Encerrar', () =>
              perform(item, 'encerrar', item.winnerCount ? 'Sortear agora' : 'Encerrar'),
            ),
            button('Cancelar', () => perform(item, 'cancelar', 'Cancelar')),
          );
        if (item.publication?.status === 'FAILED')
          actions.append(
            button('Tentar publicar de novo', () => perform(item, 'publicar', 'Tentar publicar de novo')),
          );
        if (actions.childElementCount) card.append(actions);
        list.append(card);
      }
      if (!shown.length) list.append(node('p', `Nenhum ${singular} nesta seleção.`, 'desk-empty'));
    }
    async function reload() {
      data = await load();
      renderList();
    }
    filter.onchange = renderList;
    renderList();
    function showDialog(title) {
      const header = node('header', '', 'desk-dialog-header');
      const heading = node('h2', title);
      heading.id = 'event-dialog-title';
      header.append(
        heading,
        button('Fechar', () => dialog.close()),
      );
      dialog.replaceChildren(header);
      dialog.showModal();
    }
    function perform(item, action, label) {
      showDialog(label + ' ' + singular);
      const body = node('div', '', 'desk-action-confirm'),
        status = feedback();
      const confirmation = button(
        label,
        async () => {
          if (demo) return toast('Demonstração. Entre no painel para aplicar mudanças.');
          confirmation.disabled = true;
          try {
            await post(api, path, { id: item.id, action, confirm: true });
            dialog.close();
            toast('Alteração registrada. O Discord será atualizado.');
            await reload();
          } catch (error) {
            status.textContent = error.message;
            if (!dialog.open) toast(error.message);
          } finally {
            confirmation.disabled = false;
          }
        },
        'accent',
      );
      const explanation =
        action === 'encerrar' && item.winnerCount
          ? 'As inscrições serão encerradas e o bot sorteará os ganhadores entre os inscritos.'
          : action === 'cancelar'
            ? 'As inscrições serão fechadas e a publicação será marcada como cancelada.'
            : 'O cartão do Discord será atualizado.';
      body.append(node('h3', item.name), node('p', explanation), confirmation, status);
      dialog.append(body);
    }
    function openEditor(item) {
      showDialog((item ? 'Editar ' : 'Criar ') + singular);
      const id = item?.id ?? crypto.randomUUID();
      const form = node('form', '', 'desk-form');
      const first = node('div', '', 'desk-fields');
      const name = field(first, 'Título', 'name', { required: true, minLength: 3, maxLength: 100 });
      const type = giveaway
        ? null
        : field(first, 'Tipo de evento', 'type', {
            choices: Object.entries(eventTypes).filter(([key]) => key !== 'GIVEAWAY'),
          });
      form.append(first);
      const description = field(form, 'Descrição e regras', 'description', {
        type: 'textarea',
        rows: 3,
        maxLength: 1500,
      });
      const image = field(form, 'Foto (link HTTPS)', 'image', {
        type: 'url',
        maxLength: 1500,
        hint: 'Cole o link direto da foto para exibir dentro do cartão no Discord.',
      });
      const fields = node('div', '', 'desk-fields');
      const channel = field(fields, 'Canal da publicação', 'channelId', {
        choices: channelChoices(data.channels),
        required: true,
      });
      const category = field(fields, 'Categoria', 'category', {
        required: true,
        maxLength: 50,
        value: 'Comunidade',
      });
      const start = field(fields, 'Início', 'startsAt', {
        type: 'datetime-local',
        required: true,
        value: isoLocal(Date.now() + 3600000),
      });
      const end = field(fields, giveaway ? 'Horário do sorteio' : 'Encerramento', 'endsAt', {
        type: 'datetime-local',
        required: true,
        value: isoLocal(Date.now() + (giveaway ? 86400000 : 7200000)),
      });
      const capacity = field(fields, 'Limite de inscritos', 'capacity', {
        type: 'number',
        min: 1,
        max: 1000,
        required: true,
        value: 100,
      });
      const role = field(fields, 'Cargo exigido (opcional)', 'roleId', {
        choices: [['', 'Qualquer membro'], ...data.roles.map((r) => [r.id, r.name])],
      });
      const reminder = field(fields, 'Lembrete antes do início (min)', 'reminderMinutes', {
        type: 'number',
        min: 0,
        max: 1440,
        required: true,
        value: 10,
        hint: 'Use 0 para desativar.',
      });
      const reward = giveaway
        ? null
        : field(fields, 'Pontos de recompensa do quiz', 'reward', {
            type: 'number',
            min: 0,
            max: 1000,
            required: true,
            value: 50,
          });
      const prize = field(fields, 'Prêmio', 'prize', {
        required: giveaway,
        minLength: 2,
        maxLength: 200,
        hint: 'O bot publica o resultado. A equipe entrega o prêmio.',
      });
      const winnerCount = field(fields, 'Quantidade de ganhadores', 'winnerCount', {
        type: 'number',
        min: giveaway ? 1 : 0,
        max: 20,
        required: true,
        value: giveaway ? 1 : 0,
        hint: 'Sorteio automático entre os inscritos ao encerrar. Em eventos, use 0 para não sortear.',
      });
      form.append(
        fields,
        node(
          'p',
          'Os horários usam o fuso do seu navegador. As inscrições abrem assim que o bot publica o cartão.',
          'desk-muted',
        ),
      );
      const questions = node('fieldset', '', 'desk-questions');
      questions.append(node('legend', 'Perguntas do quiz'));
      const questionList = node('div', '', 'desk-list');
      const questionInputs = new Map();
      function addQuestion(value) {
        if (questionInputs.size >= 30) return;
        const row = node('div', '', 'desk-question');
        const text = field(row, 'Pergunta', 'text', { maxLength: 1000, value: value?.text ?? '' });
        const options = field(row, 'Alternativas, uma por linha', 'options', {
          type: 'textarea',
          rows: 3,
          maxLength: 1205,
          value: value?.options.join('\n') ?? '',
        });
        const small = node('div', '', 'desk-fields');
        const answer = field(small, 'Número da alternativa correta', 'answer', {
          type: 'number',
          min: 1,
          max: 6,
          value: (value?.answer ?? 0) + 1,
        });
        const seconds = field(small, 'Tempo para responder (segundos)', 'seconds', {
          type: 'number',
          min: 10,
          max: 300,
          value: value?.seconds ?? 60,
        });
        row.append(small);
        const explanation = field(row, 'Explicação da resposta', 'explanation', {
          maxLength: 1000,
          value: value?.explanation ?? '',
        });
        questionInputs.set(row, () => ({
          text: text.value.trim(),
          options: options.value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
          answer: Number(answer.value) - 1,
          seconds: Number(seconds.value),
          explanation: explanation.value.trim(),
        }));
        row.append(
          button('Remover pergunta', () => {
            questionInputs.delete(row);
            row.remove();
          }),
        );
        questionList.append(row);
      }
      if (type) {
        questions.append(
          questionList,
          button('Adicionar pergunta', () => addQuestion()),
        );
        form.append(questions);
      }
      const sample = node('aside', '', 'desk-preview');
      sample.append(node('h3', 'Prévia do Discord'));
      const card = node('div');
      sample.append(card);
      const submit = submitButton(item ? 'Salvar alterações' : 'Criar e publicar');
      const status = feedback();
      form.append(submit, status);
      const layout = node('div', '', 'desk-layout desk-dialog-body');
      layout.append(form, sample);
      dialog.append(layout);
      if (item) {
        name.value = item.name;
        if (type) type.value = item.type;
        description.value = item.description ?? '';
        image.value = item.image ?? '';
        channel.value = item.channelId ?? '';
        channel.disabled = Boolean(item.channelId);
        category.value = item.category;
        start.value = isoLocal(item.startsAt);
        end.value = isoLocal(item.endsAt);
        capacity.value = item.capacity;
        role.value = item.roleId ?? '';
        reminder.value = item.reminderMinutes ?? 10;
        if (reward) reward.value = item.reward;
        if (prize) prize.value = item.prize ?? '';
        winnerCount.value = item.winnerCount ?? (giveaway ? 1 : 0);
        item.questions?.forEach(addQuestion);
      }
      function repaint() {
        const quiz = type?.value === 'QUIZ';
        winnerCount.disabled = quiz;
        winnerCount.parentElement.hidden = quiz;
        prize.disabled = quiz;
        prize.parentElement.hidden = quiz;
        questions.hidden = !quiz;
        questions.disabled = !quiz;
        if (reward) {
          reward.parentElement.hidden = !quiz;
          reward.disabled = !quiz;
        }
        const caption = [
          ...(!quiz && Number(winnerCount.value) > 0
            ? [
                `Prêmio: ${prize.value || '—'} · ${winnerCount.value} ganhador(es) · sorteio automático ao encerrar`,
              ]
            : []),
          `${asDate(start.value)} → ${asDate(end.value)}`,
          `${capacity.value || '—'} vagas`,
        ];
        card.replaceChildren(
          preview(
            name.value || (giveaway ? 'Título do sorteio' : 'Título do evento'),
            description.value || 'Descrição da publicação.',
            [
              ...caption.map((line) => node('p', line, 'desk-muted')),
              ...(image.value.startsWith('https://')
                ? [
                    Object.assign(node('img'), {
                      src: image.value,
                      alt: 'Foto do evento',
                      referrerPolicy: 'no-referrer',
                    }),
                  ]
                : []),
              node('span', 'Participar', 'desk-preview-control'),
              node('span', 'Sair', 'desk-preview-control'),
            ],
          ),
        );
      }
      form.oninput = repaint;
      repaint();
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (demo) return toast('Demonstração. Entre no painel para criar.');
        const startsAt = new Date(start.value),
          endsAt = new Date(end.value);
        if (endsAt <= startsAt || endsAt <= new Date()) {
          status.textContent = 'Escolha um encerramento no futuro e depois do início.';
          return;
        }
        if (image.value && !image.value.startsWith('https://')) {
          status.textContent = 'Use um link HTTPS para a foto.';
          return;
        }
        if (type?.value !== 'QUIZ' && Number(winnerCount.value) > Number(capacity.value)) {
          status.textContent = 'A quantidade de ganhadores deve caber nas vagas.';
          return;
        }
        submit.disabled = true;
        status.textContent = 'Salvando…';
        try {
          const data = {
            name: name.value.trim(),
            description: description.value.trim(),
            image: image.value.trim() || undefined,
            type: type?.value ?? 'GIVEAWAY',
            channelId: channel.value,
            category: category.value.trim(),
            roleId: role.value || undefined,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            capacity: Number(capacity.value),
            reminderMinutes: Number(reminder.value),
            reward: Number(reward?.value ?? 0),
            prize: type?.value !== 'QUIZ' ? prize.value.trim() || undefined : undefined,
            winnerCount: type?.value !== 'QUIZ' ? Number(winnerCount.value) || undefined : undefined,
            questions: type?.value === 'QUIZ' ? [...questionInputs.values()].map((read) => read()) : [],
          };
          await post(api, path, { id, action: item ? 'editar' : 'criar', data, confirm: true });
          dialog.close();
          toast('Salvo. A publicação no Discord está na fila.');
          await reload();
        } catch (error) {
          status.textContent = error.message;
          if (!dialog.open) toast(error.message);
        } finally {
          submit.disabled = false;
        }
      };
    }
  } catch (error) {
    if (current()) root.replaceChildren(node('p', error.message, 'desk-muted'));
  }
}
