import { assistantCommand } from './assistant.js';
import { libraryCommand } from './library.js';
import { SlashCommandBuilder } from 'discord.js';
import { communityCommands } from './community-commands.js';
import { utilityCommands } from './utility.js';

const challenge = new SlashCommandBuilder()
  .setName('desafio')
  .setDescription('Desafios da comunidade')
  .setDMPermission(false);
for (const [name, description] of [
  ['diario', 'Consultar o desafio diário'],
  ['semanal', 'Consultar o desafio semanal'],
] as const) {
  challenge.addSubcommand((s) =>
    s
      .setName(name)
      .setDescription(description)
      .addStringOption((o) =>
        o.setName('tecnologia').setDescription('Filtrar pela linguagem').setMaxLength(40),
      ),
  );
}
for (const [name, description] of [
  ['participar', 'Inscrever-se em um desafio'],
  ['dica', 'Receber a próxima dica; pode reduzir os pontos'],
  ['ver', 'Consultar desafio ou solução após fechamento'],
] as const) {
  challenge.addSubcommand((s) =>
    s
      .setName(name)
      .setDescription(description)
      .addStringOption((o) => o.setName('id').setDescription('ID do desafio').setRequired(true)),
  );
}
challenge.addSubcommand((s) =>
  s
    .setName('enviar')
    .setDescription('Enviar alternativa ou código para revisão manual')
    .addStringOption((o) => o.setName('id').setDescription('ID do desafio').setRequired(true))
    .addStringOption((o) =>
      o
        .setName('solucao')
        .setDescription('Número da alternativa ou código (não será executado)')
        .setRequired(true)
        .setMaxLength(6000),
    ),
);
challenge.addSubcommand((s) =>
  s
    .setName('historico')
    .setDescription('Suas submissões e resultados')
    .addIntegerOption((o) => o.setName('pagina').setDescription('Página').setMinValue(1).setMaxValue(10000)),
);
challenge.addSubcommand((s) =>
  s
    .setName('ranking')
    .setDescription('Classificação por pontos')
    .addStringOption((o) =>
      o
        .setName('periodo')
        .setDescription('Tipo do desafio')
        .addChoices({ name: 'Diário', value: 'DAILY' }, { name: 'Semanal', value: 'WEEKLY' }),
    ),
);
challenge.addSubcommand((s) => s.setName('progresso').setDescription('Suas estatísticas'));
for (const name of ['criar', 'editar'] as const)
  challenge.addSubcommand((s) => {
    s.setName(name).setDescription(
      `${name === 'criar' ? 'Criar' : 'Editar'} rascunho (gestor); formato JSON no README`,
    );
    if (name === 'editar')
      s.addStringOption((o) => o.setName('id').setDescription('ID do rascunho').setRequired(true));
    return s.addStringOption((o) =>
      o
        .setName('dados')
        .setDescription('Objeto JSON completo do desafio')
        .setRequired(true)
        .setMaxLength(6000),
    );
  });
challenge.addSubcommand((s) =>
  s
    .setName('publicar')
    .setDescription('Publicar agora ou agendar (gestor)')
    .addStringOption((o) => o.setName('id').setDescription('ID do rascunho').setRequired(true))
    .addStringOption((o) =>
      o.setName('horario').setDescription('ISO 8601 com fuso, ex.: 2027-01-20T09:00:00-03:00'),
    )
    .addBooleanOption((o) =>
      o.setName('calendario').setDescription('Usar próximo horário diário/semanal configurado'),
    ),
);
challenge.addSubcommand((s) =>
  s
    .setName('cancelar')
    .setDescription('Cancelar desafio; mantém prêmios já concedidos (staff)')
    .addStringOption((o) => o.setName('id').setDescription('ID do desafio').setRequired(true))
    .addBooleanOption((o) =>
      o.setName('confirmar').setDescription('Confirmar cancelamento').setRequired(true),
    ),
);
challenge.addSubcommand((s) =>
  s
    .setName('revisar')
    .setDescription('Revisar solução (mentor/gestor)')
    .addStringOption((o) => o.setName('submissao').setDescription('ID da submissão').setRequired(true))
    .addBooleanOption((o) => o.setName('aprovar').setDescription('Aprovar ou rejeitar').setRequired(true))
    .addStringOption((o) =>
      o
        .setName('motivo')
        .setDescription('Justificativa da revisão')
        .setMinLength(10)
        .setMaxLength(1000)
        .setRequired(true),
    )
    .addBooleanOption((o) =>
      o.setName('verificado').setDescription('Analisei plágio e padrões suspeitos').setRequired(true),
    ),
);
challenge.addSubcommand((s) =>
  s
    .setName('pendentes')
    .setDescription('Consultar soluções para revisão (staff)')
    .addStringOption((o) =>
      o.setName('submissao').setDescription('ID para consultar uma submissão específica'),
    ),
);
challenge.addSubcommand((s) =>
  s
    .setName('configurar')
    .setDescription('Configurar o servidor (gestor); formato JSON no README')
    .addStringOption((o) =>
      o
        .setName('dados')
        .setDescription('Configuração JSON; channelId é obrigatório')
        .setRequired(true)
        .setMaxLength(6000),
    )
    .addBooleanOption((o) => o.setName('confirmar').setDescription('Confirmar alteração').setRequired(true)),
);

export const commands = [
  challenge.toJSON(),
  ...communityCommands.filter((c) => c.name !== 'ia'),
  assistantCommand,
  ...utilityCommands,
  libraryCommand,
];
