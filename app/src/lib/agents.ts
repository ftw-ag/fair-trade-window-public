import { AGENT_REGISTRY_ID } from '../config';
import { suiClient } from './sui';

export type AgentView = {
  operator: string;
  org: string;
  name: string;
  manifestHash: string;
  maxTrade: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  expiresMs: number;
  active: boolean;
  createdAt: number;
};

let agentsCache: { at: number; rows: AgentView[] } | null = null;

export async function fetchAgents(force = false): Promise<AgentView[]> {
  if (!force && agentsCache && Date.now() - agentsCache.at < 30_000) return agentsCache.rows;
  try {
    const reg: any = await suiClient.getObject({
      objectId: AGENT_REGISTRY_ID,
      include: { json: true },
    });
    const tableId = reg.object?.json?.agents?.id;
    if (!tableId) return [];
    const fields: any = await suiClient.listDynamicFields({
      parentId: String(tableId),
      limit: 100,
    });
    const out: AgentView[] = [];
    for (const field of fields.dynamicFields ?? []) {
      const entry: any = await suiClient.getObject({
        objectId: field.fieldId,
        include: { json: true },
      });
      const value = entry.object?.json?.value;
      if (!value) continue;
      out.push({
        operator: String(value.operator ?? ''),
        org: String(value.org ?? ''),
        name: String(value.name ?? ''),
        manifestHash: String(value.manifest_hash ?? ''),
        maxTrade: BigInt(value.max_trade ?? 0),
        dailyLimit: BigInt(value.daily_limit ?? 0),
        spentToday: BigInt(value.spent_today ?? 0),
        expiresMs: Number(value.expires_ms ?? 0),
        active: Boolean(value.active),
        createdAt: Number(value.created_ms ?? 0),
      });
    }
    const rows = out.sort((a, b) => b.createdAt - a.createdAt);
    agentsCache = { at: Date.now(), rows };
    return rows;
  } catch {
    return agentsCache?.rows ?? [];
  }
}

export async function fetchAgentFor(operator: string): Promise<AgentView | null> {
  const agents = await fetchAgents();
  return agents.find((agent) => agent.operator.toLowerCase() === operator.toLowerCase()) ?? null;
}
