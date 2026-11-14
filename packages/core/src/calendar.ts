import type { GuildConfig } from './schemas.js';

/** Resolve the next configured wall-clock minute, including DST gaps/folds. */
export function nextCalendarDate(config: GuildConfig, period: string, now = new Date()): Date {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const target = period === 'WEEKLY' ? config.weeklyTime : config.dailyTime;
  const first = Math.floor(now.getTime() / 60000) * 60000 + 60000;
  for (let i = 0; i < 9 * 24 * 60; i++) {
    const date = new Date(first + i * 60000);
    const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
    if (
      `${parts.hour}:${parts.minute}` === target &&
      (period !== 'WEEKLY' || parts.weekday === weekdays[config.weeklyDay])
    )
      return date;
  }
  throw new Error('Não foi possível resolver o calendário.');
}
