export const CHAT_COLORS = ['cyan', 'red', 'green', 'yellow', 'blue', 'purple', 'orange', 'pink', 'teal', 'white'] as const;
export const CHAT_EFFECTS = ['wave', 'shake', 'scroll', 'flash', 'glow', 'pulse', 'bounce'] as const;

const COLORS = new Set<string>(CHAT_COLORS);
const EFFECTS = new Set<string>(CHAT_EFFECTS);

export type ParsedChat = { text: string; color: string | null; effects: string[] };

export function parseChat(raw: string): ParsedChat {
  let rest = raw;
  let color: string | null = null;
  const effects: string[] = [];
  if (rest.startsWith(':')) rest = rest.slice(1);
  else return { text: raw, color: null, effects: [] };
  for (;;) {
    if (rest.startsWith(':')) rest = rest.slice(1);
    const match = rest.match(/^([a-z0-9]+):/i);
    if (!match) break;
    const token = match[1].toLowerCase();
    if (COLORS.has(token) && !color) color = token;
    else if (EFFECTS.has(token) && !effects.includes(token)) effects.push(token);
    else break;
    rest = rest.slice(match[0].length);
  }
  return { text: rest, color, effects };
}

export function tokenPrefix(color?: string, effect?: string): string {
  return `${color ? `:${color}:` : ''}${effect ? `:${effect}:` : ''}`;
}
