import { libraryMarkdown } from './library-editor.js';
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const samples = [
  [
    'Diagnosticar um erro',
    'Estou recebendo este erro no bot. Ajude a identificar a causa e explique os próximos passos:',
  ],
  ['Revisar código', 'Revise este código e explique os problemas de forma objetiva:'],
  [
    'Melhorar publicação',
    'Melhore a chamada curta desta publicação para o Discord, sem copiar o conteúdo inteiro do arquivo:',
  ],
];
export async function renderAssistant(root, { api, guildId, demo, toast }) {
  root.replaceChildren();
  root.classList.add('assistant-workspace');
  const base = `/api/guilds/${guildId}/assistant`;
  let current = '',
    busy = false,
    cfg = {},
    pendingId = '';
  const demoConfig = {
    enabled: true,
    webEnabled: true,
    hasKey: true,
    canConfigure: true,
    canSetKey: true,
    model: 'tb-chat',
    systemPrompt:
      'Você é o auxiliar do TokenBypass. Explique erros, revise código e ajude a melhorar a comunidade, sem executar ações.',
    maxOutputTokens: 900,
    callsPerUser: 20,
    callsPerGuild: 150,
    roleIds: [],
    channelIds: ['55555555555555555'],
    channels: [{ id: '55555555555555555', name: 'ajuda-dev', type: 0 }],
    roles: [{ id: '77777777777777777', name: 'Desenvolvedores' }],
  };
  const toolbar = el('div', null, 'assistant-toolbar'),
    identity = el('div'),
    badge = el('span', 'TokenBypass API', 'subtle-chip'),
    model = el('span', '', 'library-caption'),
    configure = el('button', 'Configurar IA', 'button ghost'),
    newChat = el('button', '+ Nova conversa', 'button accent');
  identity.append(badge, model);
  toolbar.append(identity, newChat, configure);
  const status = el('p', '', 'library-status');
  status.setAttribute('role', 'status');
  const layout = el('div', null, 'assistant-layout'),
    side = el('aside', null, 'assistant-history'),
    historyTitle = el('h2', 'Suas conversas'),
    list = el('div');
  side.append(historyTitle, el('p', 'Privadas, vinculadas à sua conta.', 'library-caption'), list);
  const chat = el('section', null, 'assistant-chat'),
    messages = el('div', null, 'assistant-messages');
  messages.setAttribute('role', 'log');
  messages.setAttribute('aria-label', 'Conversa com o auxiliar');
  messages.setAttribute('aria-live', 'polite');
  const form = el('form', null, 'assistant-composer'),
    label = el('label', 'Mensagem para o auxiliar'),
    input = el('textarea');
  input.rows = 4;
  input.maxLength = 12000;
  input.minLength = 3;
  input.required = true;
  input.placeholder = 'Cole um erro, descreva sua dúvida ou peça uma revisão…';
  label.append(input);
  const foot = el('div', null, 'assistant-composer-footer'),
    privacy = el(
      'p',
      'Sua mensagem e o contexto recente serão enviados ao TokenBypass API. Não inclua senhas ou tokens.',
      'library-caption',
    ),
    send = el('button', 'Enviar pergunta', 'button accent');
  send.type = 'submit';
  foot.append(privacy, send);
  const diagnostic = el('input');
  diagnostic.type = 'checkbox';
  const diagnosticLabel = el('label', 'Incluir contagens de diagnóstico deste servidor', 'library-check');
  diagnosticLabel.prepend(diagnostic);
  form.append(label, diagnosticLabel, foot);
  chat.append(messages, form);
  layout.append(side, chat);
  root.append(toolbar, status, layout);
  function bubble(role, text) {
    const wrap = el('article', null, `assistant-bubble assistant-${role}`);
    wrap.append(
      el('p', role === 'user' ? 'Você' : 'Auxiliar TokenBypass', 'library-caption'),
      role === 'assistant' ? libraryMarkdown(text) : el('div', text, 'assistant-message-text'),
    );
    if (role === 'assistant') {
      const copy = el('button', 'Copiar resposta', 'button ghost small');
      copy.type = 'button';
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast('Resposta copiada.');
        } catch {
          toast('Selecione e copie a resposta.');
        }
      };
      wrap.append(copy);
    }
    messages.append(wrap);
    messages.scrollTop = messages.scrollHeight;
    return wrap;
  }
  function empty() {
    messages.replaceChildren();
    const welcome = el('div', null, 'assistant-welcome');
    welcome.append(
      el('span', 'DEV / ASSISTENTE', 'library-caption'),
      el('h2', 'Vamos entender e melhorar.'),
      el('p', 'Traga o contexto. Receba uma explicação, uma revisão ou um caminho para investigar.'),
    );
    const options = el('div', null, 'assistant-suggestions');
    for (const [title, text] of samples) {
      const b = el('button', title + ' ↗', 'button ghost');
      b.type = 'button';
      b.onclick = () => {
        input.value = text + '\n\n';
        input.focus();
      };
      options.append(b);
    }
    welcome.append(options, el('small', 'O auxiliar sugere. Você revisa e decide o que aplicar.'));
    messages.append(welcome);
  }
  async function refreshHistory() {
    if (demo) {
      list.replaceChildren(
        el('p', 'As conversas reais aparecem aqui após o primeiro envio.', 'library-caption'),
      );
      return;
    }
    if (!cfg.enabled || !cfg.webEnabled) return;
    const items = await api(`${base}/conversations`);
    list.replaceChildren();
    for (const row of items) {
      const b = el('button', row.title, 'assistant-history-item');
      b.classList.toggle('selected', row.id === current);
      b.onclick = async () => {
        if (busy) return;
        status.textContent = 'Abrindo conversa…';
        try {
          const result = await api(`${base}/conversations/${row.id}`);
          current = row.id;
          messages.replaceChildren();
          for (const m of result.messages) bubble(m.role, m.content);
          status.textContent = 'Conversa privada carregada.';
          await refreshHistory();
        } catch (error) {
          status.textContent = error.message;
        }
      };
      list.append(b);
    }
    if (!items.length) list.append(el('p', 'Sua primeira conversa aparecerá aqui.', 'library-caption'));
  }
  newChat.onclick = () => {
    if (busy) return;
    current = '';
    pendingId = '';
    input.value = '';
    empty();
    void refreshHistory().catch((e) => (status.textContent = e.message));
    input.focus();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (demo) return toast('Demonstração visual: nenhuma pergunta é enviada.');
    const prompt = input.value.trim();
    if (prompt.length < 3) return;
    busy = true;
    send.disabled = true;
    newChat.disabled = true;
    configure.disabled = true;
    input.disabled = true;
    status.textContent = 'O auxiliar está preparando a resposta…';
    if (messages.querySelector('.assistant-welcome')) messages.replaceChildren();
    const question = bubble('user', prompt),
      typing = bubble('assistant', 'Preparando resposta…');
    typing.classList.add('assistant-thinking');
    pendingId ||= crypto.randomUUID();
    try {
      const result = await api(`${base}/ask`, {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          requestId: pendingId,
          ...(current ? { conversationId: current } : {}),
          includeDiagnostics: diagnostic.checked,
        }),
      });
      current = result.conversationId;
      typing.remove();
      bubble('assistant', result.text);
      input.value = '';
      pendingId = '';
      status.textContent = `${result.model} · resposta recebida`;
      await refreshHistory();
    } catch (error) {
      question.remove();
      typing.remove();
      pendingId = '';
      status.textContent = error.message;
    } finally {
      busy = false;
      send.disabled = !cfg.enabled || !cfg.webEnabled || !cfg.hasKey || cfg.hasAccess === false;
      newChat.disabled = false;
      configure.disabled = false;
      input.disabled = false;
      input.focus();
    }
  };
  configure.onclick = async () => {
    const node = el('dialog', null, 'library-dialog assistant-settings'),
      head = el('div', null, 'library-dialog-head'),
      title = el('h2', 'Configurar auxiliar'),
      close = el('button', 'Fechar', 'button ghost'),
      content = el('div', null, 'library-dialog-content'),
      error = el('p', '', 'library-status is-error');
    title.id = 'assistant-config-title';
    node.setAttribute('aria-labelledby', title.id);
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
    head.append(title, close);
    node.append(head, content, error);
    root.append(node);
    node.showModal();
    const f = el('form', null, 'library-form');
    content.append(f);
    const field = (label, n) => {
        const w = el('label', label);
        w.append(n);
        f.append(w);
        return n;
      },
      check = (label, value) => {
        const n = el('input');
        n.type = 'checkbox';
        n.checked = value;
        const w = el('label', label, 'library-check');
        w.prepend(n);
        f.append(w);
        return n;
      };
    const enabled = check('Ativar auxiliar', cfg.enabled),
      web = check('Permitir conversas pelo painel', cfg.webEnabled);
    let key;
    if (cfg.canSetKey) {
      key = field(
        cfg.hasKey ? 'Chave da API · deixe vazio para manter a atual' : 'Chave da API TokenBypass',
        el('input'),
      );
      key.type = 'password';
      key.autocomplete = 'off';
      key.maxLength = 500;
      key.placeholder = cfg.hasKey ? 'Chave já cadastrada' : 'Cole a chave somente aqui';
      f.append(
        el(
          'p',
          'A chave é salva criptografada no servidor e nunca é devolvida ao navegador.',
          'library-caption',
        ),
      );
    }
    const modelSelect = field('Modelo da conversa', el('select'));
    modelSelect.append(new Option(cfg.model, cfg.model));
    const refresh = el('button', 'Carregar modelos disponíveis', 'button ghost');
    refresh.type = 'button';
    f.append(refresh);
    const modelNotice = el(
      'p',
      cfg.hasKey
        ? 'Carregue os modelos liberados para sua chave.'
        : 'Salve a chave antes de carregar os modelos.',
      'library-caption',
    );
    f.append(modelNotice);
    refresh.onclick = async () => {
      refresh.disabled = true;
      try {
        const result = demo ? { models: ['tb-chat', 'tb-reasoning'] } : await api(`${base}/models`);
        const currentModel = modelSelect.value;
        modelSelect.replaceChildren(
          ...[...new Set([currentModel, ...result.models])].map((id) => new Option(id, id)),
        );
        modelSelect.value = currentModel;
        modelNotice.textContent = `${result.models.length} modelo(s) disponível(is) para sua chave.`;
      } catch (e) {
        modelNotice.textContent = e.message;
      } finally {
        refresh.disabled = false;
      }
    };
    const modelId = field('Alias do modelo · opcional, se não estiver na lista', el('input'));
    modelId.placeholder = 'Use exatamente o alias fornecido pelo serviço';
    modelId.maxLength = 100;
    const prompt = field('Instruções permanentes do auxiliar', el('textarea'));
    prompt.rows = 7;
    prompt.maxLength = 6000;
    prompt.minLength = 10;
    prompt.required = true;
    prompt.value = cfg.systemPrompt;
    f.append(
      el(
        'p',
        'Estas instruções são enviadas em todas as perguntas. O contexto recente é incluído automaticamente; o modelo não recebe ferramentas para alterar o servidor.',
        'library-caption',
      ),
    );
    const number = (label, value, min, max) => {
      const n = field(label, el('input'));
      n.type = 'number';
      n.min = min;
      n.max = max;
      n.required = true;
      n.value = value;
      return n;
    };
    const tokens = number('Limite de resposta · tokens', cfg.maxOutputTokens, 64, 2000),
      perUser = number('Perguntas por pessoa / dia', cfg.callsPerUser, 1, 100),
      perGuild = number('Perguntas do servidor / dia', cfg.callsPerGuild, 1, 2000);
    const channels = field('Canais do Discord onde /ia pode responder', el('select'));
    channels.multiple = true;
    channels.size = 5;
    for (const c of cfg.channels.filter((c) => c.type === 0)) {
      const o = new Option('# ' + c.name, c.id);
      o.selected = cfg.channelIds.includes(c.id);
      channels.append(o);
    }
    const roles = field(
      'Cargos autorizados · vazio permite qualquer membro nos canais escolhidos',
      el('select'),
    );
    roles.multiple = true;
    roles.size = 5;
    for (const r of cfg.roles) {
      const o = new Option(r.name, r.id);
      o.selected = cfg.roleIds.includes(r.id);
      roles.append(o);
    }
    const submit = el('button', 'Salvar configuração', 'button accent');
    submit.type = 'submit';
    f.append(submit);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (demo) return toast('Demonstração somente para leitura.');
      submit.disabled = true;
      try {
        await api(`${base}/settings`, {
          method: 'PUT',
          body: JSON.stringify({
            config: {
              enabled: enabled.checked,
              webEnabled: web.checked,
              model: modelId.value.trim() || modelSelect.value,
              systemPrompt: prompt.value,
              maxOutputTokens: Number(tokens.value),
              callsPerUser: Number(perUser.value),
              callsPerGuild: Number(perGuild.value),
              channelIds: [...channels.selectedOptions].map((o) => o.value),
              roleIds: [...roles.selectedOptions].map((o) => o.value),
            },
            ...(key?.value ? { apiKey: key.value } : {}),
          }),
        });
        if (key) key.value = '';
        cfg = await api(`${base}/settings`);
        applyState();
        error.textContent = '';
        modelNotice.textContent = 'Configuração salva. Você pode carregar os modelos agora.';
        toast('Auxiliar configurado.');
        void refreshHistory().catch(() => {});
      } catch (e) {
        error.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    };
  };
  function applyState() {
    model.textContent = `${cfg.model} · ${cfg.enabled ? 'ativado' : 'desativado'}`;
    configure.hidden = !cfg.canConfigure;
    diagnosticLabel.hidden = !cfg.canConfigure;
    send.disabled = !cfg.enabled || !cfg.webEnabled || !cfg.hasKey || cfg.hasAccess === false;
    status.textContent = !cfg.hasKey
      ? cfg.canSetKey
        ? 'Cadastre a chave em Configurar IA para começar.'
        : 'O dono precisa cadastrar a chave do serviço para começar.'
      : !cfg.enabled
        ? 'Ative o auxiliar em Configurar IA.'
        : !cfg.webEnabled
          ? 'O chat web está desativado.'
          : cfg.hasAccess === false
            ? 'Seu cargo não tem acesso ao assistente.'
            : 'Suas conversas ficam separadas das conversas de outras pessoas.';
  }
  empty();
  try {
    cfg = demo ? demoConfig : await api(`${base}/settings`);
    applyState();
    await refreshHistory();
  } catch (error) {
    status.textContent = error.message;
    send.disabled = true;
    configure.hidden = true;
  }
}
