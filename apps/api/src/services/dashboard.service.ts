import crypto from 'node:crypto';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';
import { ForbiddenError, NotFoundError } from '../utils/AppError.js';

export interface DashboardWidget {
  id: string;
  title: string;
  datasetId: string;
  widgetType: 'bar' | 'line' | 'area' | 'pie' | 'kpi';
  width: 'half' | 'full';
  config: Record<string, unknown>;
}

export interface DashboardRecord {
  id: string;
  name: string;
  description: string | null;
  layout: DashboardWidget[];
  kpi_config: Array<Record<string, unknown>>;
  created_at: string;
  updated_at: string;
}

interface InternalDashboardRow extends DashboardRecord {
  owner_id: string;
}

export async function listDashboards(ownerId: string): Promise<DashboardRecord[]> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    return db
      .collection<DashboardRecord>('custom_dashboards')
      .find({ owner_id: ownerId }, { projection: { _id: 0, owner_id: 0 } })
      .sort({ updated_at: -1 })
      .toArray();
  }

  const res = await query<DashboardRecord>(
    `SELECT id, name, description, layout, kpi_config, created_at, updated_at
     FROM custom_dashboards
     WHERE owner_id = $1
     ORDER BY updated_at DESC`,
    [ownerId]
  );
  return res.rows;
}

export async function createDashboard(
  ownerId: string,
  input: {
    name: string;
    description?: string;
    layout: DashboardWidget[];
    kpiConfig?: Array<Record<string, unknown>>;
  }
): Promise<DashboardRecord> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const now = new Date().toISOString();
    const doc: InternalDashboardRow = {
      id: crypto.randomUUID(),
      owner_id: ownerId,
      name: input.name,
      description: input.description ?? null,
      layout: input.layout,
      kpi_config: input.kpiConfig ?? [],
      created_at: now,
      updated_at: now,
    };
    await db.collection('custom_dashboards').insertOne({ ...doc });
    const { owner_id: _o, ...rest } = doc;
    return rest;
  }

  const res = await query<DashboardRecord>(
    `INSERT INTO custom_dashboards (owner_id, name, description, layout, kpi_config)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     RETURNING id, name, description, layout, kpi_config, created_at, updated_at`,
    [
      ownerId,
      input.name,
      input.description ?? null,
      JSON.stringify(input.layout),
      JSON.stringify(input.kpiConfig ?? []),
    ]
  );
  return res.rows[0];
}

export async function updateDashboard(
  id: string,
  ownerId: string,
  input: {
    name?: string;
    description?: string;
    layout?: DashboardWidget[];
    kpiConfig?: Array<Record<string, unknown>>;
  }
): Promise<DashboardRecord> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection<InternalDashboardRow>('custom_dashboards');
    const existing = await col.findOne({ id }, { projection: { _id: 0 } });
    if (!existing) throw new NotFoundError(`Dashboard '${id}' was not found.`);
    if (existing.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to modify this dashboard.');
    }
    const updated = await col.findOneAndUpdate(
      { id, owner_id: ownerId },
      {
        $set: {
          name: input.name ?? existing.name,
          description: input.description !== undefined ? input.description : existing.description,
          layout: input.layout ?? existing.layout,
          kpi_config: input.kpiConfig ?? existing.kpi_config,
          updated_at: new Date().toISOString(),
        },
      },
      { returnDocument: 'after', projection: { _id: 0, owner_id: 0 } }
    );
    if (!updated) throw new NotFoundError(`Dashboard '${id}' was not found.`);
    return updated;
  }

  const existing = await query<InternalDashboardRow>(
    `SELECT id, owner_id, name, description, layout, kpi_config, created_at, updated_at
     FROM custom_dashboards WHERE id = $1`,
    [id]
  );

  if (existing.rows.length === 0) {
    throw new NotFoundError(`Dashboard '${id}' was not found.`);
  }
  if (existing.rows[0].owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to modify this dashboard.');
  }

  const curr = existing.rows[0];
  const res = await query<DashboardRecord>(
    `UPDATE custom_dashboards
     SET name = $1, description = $2, layout = $3::jsonb, kpi_config = $4::jsonb
     WHERE id = $5 AND owner_id = $6
     RETURNING id, name, description, layout, kpi_config, created_at, updated_at`,
    [
      input.name ?? curr.name,
      input.description !== undefined ? input.description : curr.description,
      JSON.stringify(input.layout ?? curr.layout),
      JSON.stringify(input.kpiConfig ?? curr.kpi_config),
      id,
      ownerId,
    ]
  );
  return res.rows[0];
}

export async function deleteDashboard(id: string, ownerId: string): Promise<void> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection<InternalDashboardRow>('custom_dashboards');
    const existing = await col.findOne({ id });
    if (!existing) throw new NotFoundError(`Dashboard '${id}' was not found.`);
    if (existing.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to delete this dashboard.');
    }
    await col.deleteOne({ id, owner_id: ownerId });
    return;
  }

  const existing = await query<{ owner_id: string }>(
    `SELECT owner_id FROM custom_dashboards WHERE id = $1`,
    [id]
  );
  if (existing.rows.length === 0) {
    throw new NotFoundError(`Dashboard '${id}' was not found.`);
  }
  if (existing.rows[0].owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to delete this dashboard.');
  }
  await query(`DELETE FROM custom_dashboards WHERE id = $1 AND owner_id = $2`, [id, ownerId]);
}
