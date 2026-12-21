export const ATLAS_PLAN_ID = /^[a-z0-9][a-z0-9-]*--[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ROW_ID = /^(?:T\d+|[DX][1-9]\d*|F[1-4]|P1)$/;

export interface AtlasDestination {
  planId: string;
  rowId?: string;
  evidence?: boolean;
}

export function parseAtlasLink(url: string): AtlasDestination | undefined {
  if (!url.startsWith("atlas:") || /\s/.test(url)) return undefined;
  const [planId, rowId, extra] = url.slice("atlas:".length).split("/");
  if (!planId || !ATLAS_PLAN_ID.test(planId) || extra !== undefined || (rowId !== undefined && !ROW_ID.test(rowId))) return undefined;
  return { planId, ...(rowId ? { rowId } : {}) };
}

export type OpenAtlas = (destination: AtlasDestination) => void;
