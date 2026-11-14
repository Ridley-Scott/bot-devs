import { SlashCommandBuilder, type SlashCommandSubcommandBuilder } from 'discord.js';
export const commandCatalog: Record<string, string[]> = {
  mensagem: ['enviar', 'embed', 'imagem'],
  bot: ['personalizar'],
  staff: ['listar', 'configurar'],
  cargos: ['listar', 'criar', 'editar', 'excluir', 'adicionar', 'remover'],
  battle: ['desafiar', 'aceitar', 'recusar', 'entrar', 'sair', 'perfil', 'ranking', 'historico'],
  torneio: ['listar', 'inscrever', 'chaveamento', 'criar', 'iniciar', 'cancelar', 'resultado'],
  perfil: [],
  level: ['ver', 'configurar'],
  rank: [],
  ranking: [],
  cargo: ['escolher', 'listar', 'configurar'],
  xp: ['historico', 'adicionar', 'remover', 'definir'],
  titulo: ['selecionar'],
  squad: [
    'criar',
    'buscar',
    'entrar',
    'sair',
    'perfil',
    'ranking',
    'convidar',
    'aceitar',
    'expulsar',
    'promover',
    'transferir',
    'batalha',
    'administrar',
  ],
  coins: [],
  economia: ['extrato', 'adicionar', 'remover'],
  daily: [],
  loja: ['abrir', 'comprar', 'presentear', 'item-criar', 'item-editar', 'item-remover'],
  inventario: [],
  item: ['usar'],
  conquistas: ['listar', 'progresso', 'ranking'],
  medalhas: [],
  medalha: ['equipar'],
  conquista: ['criar', 'editar', 'conceder', 'revogar'],
  rep: ['dar', 'perfil', 'historico', 'ranking', 'denunciar', 'remover', 'investigar', 'configurar'],
  quiz: ['iniciar', 'aleatorio', 'categoria', 'responder', 'ranking', 'historico'],
  evento: ['listar', 'participar', 'sair', 'criar', 'editar', 'iniciar', 'encerrar', 'premiar'],
  duvida: [
    'criar',
    'buscar',
    'minhas',
    'responder',
    'resolver',
    'reabrir',
    'chamar-mentor',
    'atribuir',
    'fechar',
    'configurar',
  ],
  ia: [
    'perguntar',
    'explicar',
    'erro',
    'revisar',
    'testes',
    'algoritmo',
    'exercicio',
    'dica',
    'configurar',
    'limite',
    'canais',
    'estatisticas',
    'ativar',
    'desativar',
  ],
  mod: [
    'ban',
    'unban',
    'kick',
    'timeout',
    'warn',
    'warnings',
    'unwarn',
    'clear',
    'lock',
    'unlock',
    'slowmode',
    'configurar',
  ],
  ticket: [
    'abrir',
    'fechar',
    'avaliar',
    'assumir',
    'transferir',
    'transcricao',
    'participante',
    'configurar',
  ],
};
function options<T extends SlashCommandBuilder | SlashCommandSubcommandBuilder>(builder: T): T {
  builder.addAttachmentOption((o) =>
    o.setName('arquivo').setDescription('Imagem PNG, JPEG, GIF ou WebP; até 8 MB'),
  );
  builder.addStringOption((o) => o.setName('id').setDescription('ID do registro, evento, item ou desafio'));
  builder.addUserOption((o) => o.setName('usuario').setDescription('Membro alvo'));
  builder.addStringOption((o) =>
    o.setName('dados').setDescription('Parâmetros adicionais em JSON; exemplos no README').setMaxLength(6000),
  );
  builder.addStringOption((o) =>
    o.setName('texto').setDescription('Texto, pergunta ou assunto').setMaxLength(4000),
  );
  builder.addIntegerOption((o) =>
    o.setName('valor').setDescription('Quantidade ou valor').setMinValue(0).setMaxValue(1000000),
  );
  builder.addStringOption((o) =>
    o.setName('motivo').setDescription('Justificativa da ação').setMinLength(10).setMaxLength(500),
  );
  builder.addChannelOption((o) => o.setName('canal').setDescription('Canal de destino'));
  builder.addBooleanOption((o) =>
    o.setName('confirmar').setDescription('Confirmar ação sensível ou envio do texto à IA'),
  );
  return builder;
}
commandCatalog.batalha = commandCatalog.battle!;
export const communityCommands = Object.entries(commandCatalog).map(([name, actions]) => {
  const builder = new SlashCommandBuilder()
    .setName(name)
    .setDescription(`Dev Community • ${name}`)
    .setDMPermission(false);
  if (actions.length)
    for (const action of actions)
      builder.addSubcommand((s) =>
        options(s.setName(action).setDescription(`${name}: ${action}. Permissões verificadas ao executar.`)),
      );
  else options(builder);
  return builder.toJSON();
});
