import type { APIEmbed, User } from 'discord.js';
const labels: Record<string, string> = {
  userId: 'Membro',
  coins: 'DevCoins',
  xp: 'Experiência',
  level: 'Nível',
  nextLevelXp: 'Próximo nível',
  title: 'Título',
  medals: 'Medalhas',
  id: 'ID',
  name: 'Nome',
  status: 'Situação',
  score: 'Pontuação',
  mmr: 'Classificação',
  amount: 'Quantidade',
  reason: 'Motivo',
  currency: 'Moeda',
  price: 'Preço',
  stock: 'Estoque',
  reward: 'Recompensa',
  language: 'Tecnologia',
  difficulty: 'Dificuldade',
  period: 'Frequência',
  statement: 'Enunciado',
  options: 'Alternativas',
  closesAt: 'Encerra em',
  createdAt: 'Criado em',
  updatedAt: 'Atualizado em',
  confirm: 'Confirmação',
  ok: 'Concluído',
  content: 'Conteúdo',
  balance: 'Saldo',
  members: 'Membros',
};
const hidden = new Set(['guildId', 'progress', 'realMoney', 'tests', 'solution', 'answer', 'csrf']);
function display(value: unknown, depth = 0): string {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (typeof value === 'number') return new Intl.NumberFormat('pt-BR').format(value);
  if (value instanceof Date) return `<t:${Math.floor(value.getTime() / 1000)}:f>`;
  if (Array.isArray(value))
    return value.length
      ? value
          .slice(0, 10)
          .map((item, index) => `${index + 1}. ${display(item, depth + 1)}`)
          .join('\n')
      : 'Nenhum registro ainda.';
  if (typeof value === 'object') {
    if (depth > 2) return 'Detalhes disponíveis no painel.';
    return (
      Object.entries(value)
        .filter(([key]) => !hidden.has(key))
        .slice(0, 8)
        .map(([key, item]) => `**${labels[key] ?? key}:** ${display(item, depth + 1)}`)
        .join('\n') || 'Concluído.'
    );
  }
  return String(value);
}
export function resultEmbed(command: string, result: unknown, user: User): APIEmbed {
  const profile = ['perfil', 'rank', 'level'].includes(command);
  const embed: APIEmbed = {
    color: 0xc2f970,
    title: profile ? `Perfil · ${user.displayName}` : `Dev Community · ${command}`,
    thumbnail: { url: user.displayAvatarURL({ size: 256 }) },
    footer: { text: 'Dev Community · Sua comunidade em movimento' },
    timestamp: new Date().toISOString(),
  };
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const data = result as Record<string, unknown>;
    embed.fields = Object.entries(data)
      .filter(([key, value]) => !hidden.has(key) && value != null)
      .slice(0, 12)
      .map(([key, value]) => ({
        name: labels[key] ?? key,
        value: display(value).slice(0, 400) || '—',
        inline: typeof value !== 'object' && String(value).length < 80,
      }));
    if (profile && typeof data.progress === 'number') {
      const filled = Math.round(Math.max(0, Math.min(1, data.progress)) * 10);
      embed.description = `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} **${Math.round(data.progress * 100)}%** para o próximo nível`;
    }
  } else {
    embed.description = display(result).slice(0, 3800);
    if (Array.isArray(result) && result.length > 10)
      embed.footer = {
        text: `Mostrando 10 de ${result.length} registros. Lista completa no arquivo privado.`,
      };
  }
  return embed;
}
