const number = (key, label, value, min, max) => ({ key, label, type: 'number', value, min, max });
const choice = (key, label, source, multiple = false, optional = false) => ({
  key,
  label,
  type: 'choice',
  source,
  multiple,
  optional,
});
const toggle = (key, label, value = false) => ({ key, label, type: 'boolean', value });
const text = (key, label, value = '', type = 'text') => ({ key, label, value, type });
export const settingsFields = {
  logs: [
    toggle('enabled', 'Enviar registros para o Discord'),
    choice('channelId', 'Canal privado de logs', 'textChannels'),
  ],
  base: [
    choice('channelId', 'Canal de desafios · opcional', 'textChannels', false, true),
    text('timezone', 'Fuso horário', 'America/Sao_Paulo'),
    text('dailyTime', 'Horário do desafio diário', '09:00', 'time'),
    text('weeklyTime', 'Horário do desafio semanal', '09:00', 'time'),
    {
      key: 'weeklyDay',
      label: 'Dia do desafio semanal',
      type: 'choice',
      source: 'weekdays',
      value: 1,
      numeric: true,
    },
    choice('mentorRoleIds', 'Cargos de mentores', 'roles', true),
    choice('allowedRoleIds', 'Cargos que podem participar · vazio libera todos', 'roles', true),
    {
      ...choice('difficulties', 'Dificuldades disponíveis', 'difficulties', true),
      value: ['FACIL', 'MEDIO', 'DIFICIL'],
    },
    number('maxAttempts', 'Tentativas por desafio', 3, 1, 20),
    number('cooldownSeconds', 'Intervalo entre tentativas · segundos', 60, 0, 86400),
    number('hintPenalty', 'Desconto por dica · pontos', 10, 0, 10000),
    number('defaultReward', 'Recompensa padrão', 100, 0, 10000),
    number('maxReward', 'Limite de recompensa', 1000, 1, 10000),
    number('largeRewardThreshold', 'Recompensa que exige confirmação extra', 500, 1, 10000),
  ],
  levels: [
    number('base', 'XP base dos níveis', 100, 10, 10000),
    number('cooldownSeconds', 'Intervalo de XP · segundos', 60, 10, 86400),
    number('dailyCap', 'Limite diário de XP', 200, 0, 10000),
    number('messageXp', 'XP por mensagem qualificada', 10, 0, 100),
    choice('excludedChannels', 'Canais sem XP', 'textChannels', true),
    {
      key: 'roles',
      label: 'Cargos automáticos por nível',
      type: 'rules',
      fields: [number('level', 'Nível', 1, 1, 1000), choice('roleId', 'Cargo', 'roles')],
    },
  ],
  questions: [
    choice('channelId', 'Canal da central de dúvidas', 'questionChannels'),
    number('escalationHours', 'Avisar mentores após · horas', 24, 1, 168),
  ],
  ai: [
    toggle('enabled', 'Ativar o assistente de IA'),
    choice('channelIds', 'Canais autorizados para IA', 'textChannels', true),
    {
      ...number('dailyBudgetMicros', 'Orçamento diário do servidor · US$', 1000000, 0.000001, 100),
      type: 'money',
    },
    {
      ...number('userBudgetMicros', 'Orçamento diário por pessoa · US$', 100000, 0.000001, 10),
      type: 'money',
    },
    number('callsPerUser', 'Consultas diárias por pessoa', 10, 1, 100),
    number('maxOutputTokens', 'Tamanho máximo da resposta · tokens', 500, 64, 2000),
    {
      key: 'roleQuotas',
      label: 'Consultas diárias por cargo',
      type: 'rules',
      fields: [choice('roleId', 'Cargo', 'roles'), number('calls', 'Consultas', 10, 1, 100)],
    },
  ],
  moderation: [
    toggle('blockEveryone', 'Bloquear menções a todos', true),
    number('maxLinks', 'Links por mensagem', 5, 0, 30),
    number('capsPercent', 'Limite de maiúsculas · % (zero desativa)', 85, 0, 100),
    toggle('enabled', 'Ativar moderação automática'),
    toggle('blockInvites', 'Bloquear convites de outros servidores', true),
    number('floodCount', 'Limite de mensagens repetidas', 6, 3, 30),
    number('mentionLimit', 'Limite de menções por mensagem', 5, 1, 30),
    number('raidThreshold', 'Entradas rápidas para alerta de raid', 10, 3, 100),
    choice('logChannelId', 'Canal de registros', 'textChannels', false, true),
    choice('excludedRoles', 'Cargos dispensados da moderação automática', 'roles', true),
    choice('excludedChannels', 'Canais dispensados', 'textChannels', true),
    { key: 'words', label: 'Palavras bloqueadas', type: 'list' },
    { key: 'blockedDomains', label: 'Domínios bloqueados', type: 'list' },
  ],
  tickets: [
    choice('categoryId', 'Categoria dos tickets privados', 'categories'),
    choice('staffRoleIds', 'Cargos de atendentes', 'roles', true),
    number('retentionDays', 'Guardar transcrições por · dias', 7, 1, 90),
    number('escalationHours', 'Avisar equipe após · horas', 1, 1, 72),
  ],
  reputation: [
    number('dailyLimit', 'Avaliações por dia', 5, 1, 20),
    number('cooldownHours', 'Intervalo entre avaliações · horas', 1, 1, 168),
    number('pairDays', 'Intervalo para avaliar a mesma pessoa · dias', 7, 1, 365),
  ],
};

export function renderSettings(container, module, current, metadata) {
  container.replaceChildren();
  if (['levels', 'moderation'].includes(module) && metadata.runtime?.messageContent === false) {
    const notice = document.createElement('p');
    notice.className = 'notice config-wide';
    notice.textContent =
      'A leitura de mensagens está desativada no bot. As regras serão salvas, mas automod e XP por mensagem precisam dos intents de mensagens habilitados no Discord e da ativação inicial na VPS.';
    container.append(notice);
  }
  const channels = metadata.channels ?? [];
  const sources = {
    roles: metadata.roles ?? [],
    textChannels: channels.filter((channel) => (channel.type ?? 0) === 0),
    questionChannels: channels.filter((channel) => [0, 15].includes(channel.type ?? 0)),
    categories: channels.filter((channel) => channel.type === 4),
    weekdays: [
      'Domingo',
      'Segunda-feira',
      'Terça-feira',
      'Quarta-feira',
      'Quinta-feira',
      'Sexta-feira',
      'Sábado',
    ].map((name, id) => ({ id: String(id), name })),
    difficulties: [
      { id: 'FACIL', name: 'Fácil' },
      { id: 'MEDIO', name: 'Médio' },
      { id: 'DIFICIL', name: 'Difícil' },
    ],
  };
  function field(def, value, parent) {
    const wrapper = document.createElement(
      ['rules', 'list'].includes(def.type) || def.multiple ? 'div' : 'label',
    );
    wrapper.className = 'config-field';
    const caption = document.createElement('span');
    caption.textContent = def.label;
    wrapper.append(caption);
    parent.append(wrapper);
    const initial = value ?? def.value;
    if (def.type === 'rules' || def.type === 'list') {
      wrapper.classList.add('config-wide');
      const list = document.createElement('div');
      const entries = [];
      function add(value) {
        const row = document.createElement('div');
        row.className = 'config-rule';
        const readers =
          def.type === 'rules'
            ? def.fields.map((child) => [child.key, field(child, value?.[child.key], row)])
            : [['value', field(text('value', 'Valor'), value, row)]];
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'button ghost small';
        remove.textContent = 'Remover';
        const entry = { row, readers };
        remove.onclick = () => {
          row.remove();
          entries.splice(entries.indexOf(entry), 1);
        };
        row.append(remove);
        entries.push(entry);
        list.append(row);
      }
      for (const item of initial ?? []) add(item);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button ghost small';
      button.textContent = '+ Adicionar';
      button.onclick = () => add(def.type === 'rules' ? {} : '');
      wrapper.append(list, button);
      return () =>
        entries
          .map((entry) => {
            const result = Object.fromEntries(entry.readers.map(([key, read]) => [key, read()]));
            return def.type === 'list' ? result.value.trim() : result;
          })
          .filter((value) => def.type !== 'list' || value.length);
    }
    if (def.type === 'choice' && def.multiple) {
      const choices = document.createElement('div');
      choices.className = 'config-choices';
      const inputs = (sources[def.source] ?? []).map((option) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = option.id;
        input.checked = (initial ?? []).includes(option.id);
        label.append(input, document.createTextNode(option.name));
        choices.append(label);
        return input;
      });
      if (!inputs.length) choices.textContent = 'Nenhuma opção disponível neste servidor.';
      wrapper.append(choices);
      return () => inputs.filter((input) => input.checked).map((input) => input.value);
    }
    const input = document.createElement(def.type === 'choice' ? 'select' : 'input');
    if (def.type === 'choice') {
      input.append(new Option(def.optional ? 'Não usar' : 'Selecione uma opção', ''));
      for (const option of sources[def.source] ?? []) input.append(new Option(option.name, option.id));
      input.required = !def.optional;
    } else {
      input.type = def.type === 'boolean' ? 'checkbox' : def.type === 'money' ? 'number' : def.type;
      if (def.min !== undefined) input.min = def.min;
      if (def.max !== undefined) input.max = def.max;
      if (def.type === 'money') input.step = '0.000001';
      input.required = def.type !== 'boolean';
    }
    if (def.type === 'boolean') {
      input.checked = Boolean(initial);
      wrapper.classList.add('checkbox');
    } else input.value = def.type === 'money' ? Number(initial) / 1000000 : (initial ?? '');
    wrapper.append(input);
    return () =>
      def.type === 'boolean'
        ? input.checked
        : ['number', 'money'].includes(def.type) || def.numeric
          ? Math.round(Number(input.value) * (def.type === 'money' ? 1000000 : 1))
          : def.optional && !input.value
            ? undefined
            : input.value;
  }
  const readers = (settingsFields[module] ?? []).map((def) => [
    def.key,
    field(def, current[def.key], container),
  ]);
  return () =>
    Object.fromEntries(
      readers.map(([key, read]) => [key, read()]).filter(([, value]) => value !== undefined),
    );
}
