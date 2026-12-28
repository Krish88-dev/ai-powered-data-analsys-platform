import crypto from 'node:crypto';
import path from 'node:path';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';
import { ForbiddenError, NotFoundError } from '../utils/AppError.js';
import {
  resolveSafeUploadPath,
  safeRemoveFile,
  validateUploadedFileContent,
} from '../utils/fileSecurity.js';
import {
  previewDatasetWithAiService,
  profileDatasetWithAiService,
  type AiColumnProfile,
  type AiDatasetPreviewResponse,
  type AiDatasetStatistics,
} from './aiClient.service.js';

export interface ColumnSchema {
  name: string;
  inferredType: string;
}

export interface DatasetProfileSummary {
  statistics: AiDatasetStatistics;
  columns: AiColumnProfile[];
}

export interface DatasetRecord {
  id: string;
  name: string;
  original_filename: string;
  file_format: string;
  mime_type: string | null;
  file_size_bytes: number;
  row_count: number | null;
  column_count: number | null;
  missing_values_count: number;
  duplicate_rows_count: number;
  numerical_columns_count: number;
  categorical_columns_count: number;
  columns_schema: ColumnSchema[];
  profile_summary: DatasetProfileSummary | Record<string, never>;
  status: 'uploaded' | 'validated' | 'queued' | 'archived' | 'error';
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface InternalDatasetRow extends DatasetRecord {
  owner_id: string;
  storage_path: string | null;
  file_hash?: string;
}

export interface ListDatasetsParams {
  ownerId: string;
  search?: string;
  status?: string;
  page?: number;
  limit?: number;
  offset?: number;
}

export interface CreateDatasetInput {
  ownerId: string;
  name: string;
  description?: string;
  file: Express.Multer.File;
}

const PUBLIC_DATASET_COLUMNS = `
  id, name, original_filename, file_format, mime_type,
  file_size_bytes::int AS file_size_bytes, row_count, column_count,
  missing_values_count, duplicate_rows_count,
  numerical_columns_count, categorical_columns_count,
  columns_schema, profile_summary, status, description, created_at, updated_at
`;

function sanitizeDatasetRow(row: InternalDatasetRow): DatasetRecord {
  const { owner_id: _owner, storage_path: _storage, file_hash: _hash, ...publicFields } = row;
  return publicFields;
}

async function fetchDatasetWithAccessCheck(
  id: string,
  ownerId: string
): Promise<InternalDatasetRow> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const doc = await db.collection<InternalDatasetRow>('datasets').findOne(
      { id },
      { projection: { _id: 0 } }
    );
    if (!doc) {
      throw new NotFoundError(`Dataset '${id}' was not found.`);
    }
    if (doc.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to access this dataset.');
    }
    return doc;
  }

  const result = await query<InternalDatasetRow>(
    `SELECT ${PUBLIC_DATASET_COLUMNS}, owner_id, storage_path
     FROM datasets
     WHERE id = $1`,
    [id]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError(`Dataset '${id}' was not found.`);
  }

  const record = result.rows[0];
  if (record.owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to access this dataset.');
  }

  return record;
}

export async function listDatasets(params: ListDatasetsParams) {
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
  const page = params.page ? Math.max(params.page, 1) : undefined;
  const offset = page !== undefined ? (page - 1) * limit : Math.max(params.offset ?? 0, 0);

  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection<InternalDatasetRow>('datasets');
    const filter: Record<string, unknown> = { owner_id: params.ownerId };

    if (params.search && params.search.trim()) {
      const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [{ name: regex }, { original_filename: regex }];
    }
    if (params.status && params.status !== 'all') {
      filter.status = params.status;
    }

    const total = await col.countDocuments(filter);
    const docs = await col
      .find(filter, { projection: { _id: 0, owner_id: 0, storage_path: 0, file_hash: 0 } })
      .sort({ created_at: -1 })
      .skip(offset)
      .limit(limit)
      .toArray();

    return {
      items: docs as unknown as DatasetRecord[],
      total,
      limit,
      offset,
      page: Math.floor(offset / limit) + 1,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  const conditions: string[] = ['owner_id = $1'];
  const values: unknown[] = [params.ownerId];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim()}%`);
    conditions.push(`(name ILIKE $${values.length} OR original_filename ILIKE $${values.length})`);
  }

  if (params.status && params.status !== 'all') {
    values.push(params.status);
    conditions.push(`status = $${values.length}`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const countResult = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM datasets ${whereClause}`,
    values
  );
  const total = Number(countResult.rows[0]?.count ?? 0);

  const dataValues = [...values, limit, offset];
  const dataResult = await query<DatasetRecord>(
    `SELECT ${PUBLIC_DATASET_COLUMNS}
     FROM datasets
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}`,
    dataValues
  );

  return {
    items: dataResult.rows,
    total,
    limit,
    offset,
    page: Math.floor(offset / limit) + 1,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getAuthorizedDatasetFile(
  id: string,
  ownerId: string
): Promise<{
  id: string;
  name: string;
  originalFilename: string;
  mimeType: string | null;
  filePath: string;
}> {
  const record = await fetchDatasetWithAccessCheck(id, ownerId);
  if (!record.storage_path) {
    throw new NotFoundError('Dataset source file is not available.');
  }
  return {
    id: record.id,
    name: record.name,
    originalFilename: record.original_filename,
    mimeType: record.mime_type,
    filePath: resolveSafeUploadPath(record.storage_path),
  };
}

export async function getDatasetById(id: string, ownerId: string): Promise<DatasetRecord> {
  const record = await fetchDatasetWithAccessCheck(id, ownerId);
  return sanitizeDatasetRow(record);
}

export async function reprofileDataset(id: string, ownerId: string): Promise<DatasetRecord> {
  const record = await fetchDatasetWithAccessCheck(id, ownerId);
  if (!record.storage_path) {
    throw new NotFoundError('Dataset source file is not available.');
  }

  const safePath = resolveSafeUploadPath(record.storage_path);
  const aiProfile = await profileDatasetWithAiService(
    safePath,
    record.original_filename,
    record.mime_type,
    10
  );

  const columnsSchema: ColumnSchema[] = aiProfile.columns.map((col) => ({
    name: col.name,
    inferredType: col.semantic_type,
  }));

  const profileSummary: DatasetProfileSummary = {
    statistics: aiProfile.statistics,
    columns: aiProfile.columns,
  };

  if (isMongoActive()) {
    const db = await getMongoDb();
    const updated = await db.collection<InternalDatasetRow>('datasets').findOneAndUpdate(
      { id, owner_id: ownerId },
      {
        $set: {
          row_count: aiProfile.statistics.total_records,
          column_count: aiProfile.statistics.total_columns,
          missing_values_count: aiProfile.statistics.missing_values,
          duplicate_rows_count: aiProfile.statistics.duplicate_records,
          numerical_columns_count: aiProfile.statistics.numerical_columns,
          categorical_columns_count: aiProfile.statistics.categorical_columns,
          columns_schema: columnsSchema,
          profile_summary: profileSummary,
          updated_at: new Date().toISOString(),
        },
      },
      { returnDocument: 'after', projection: { _id: 0, owner_id: 0, storage_path: 0, file_hash: 0 } }
    );
    if (!updated) throw new NotFoundError(`Dataset '${id}' was not found.`);
    return updated;
  }

  const res = await query<DatasetRecord>(
    `UPDATE datasets
     SET row_count = $1, column_count = $2, missing_values_count = $3,
         duplicate_rows_count = $4, numerical_columns_count = $5,
         categorical_columns_count = $6, columns_schema = $7::jsonb,
         profile_summary = $8::jsonb
     WHERE id = $9 AND owner_id = $10
     RETURNING ${PUBLIC_DATASET_COLUMNS}`,
    [
      aiProfile.statistics.total_records,
      aiProfile.statistics.total_columns,
      aiProfile.statistics.missing_values,
      aiProfile.statistics.duplicate_records,
      aiProfile.statistics.numerical_columns,
      aiProfile.statistics.categorical_columns,
      JSON.stringify(columnsSchema),
      JSON.stringify(profileSummary),
      id,
      ownerId,
    ]
  );
  return res.rows[0];
}

export async function createDataset(input: CreateDatasetInput): Promise<DatasetRecord> {
  const ext = path.extname(input.file.originalname).toLowerCase();
  const format = ext.replace('.', '') || 'unknown';

  try {
    const { sha256 } = await validateUploadedFileContent(input.file.path, ext);

    const aiProfile = await profileDatasetWithAiService(
      input.file.path,
      input.file.originalname,
      input.file.mimetype,
      10
    );

    const columnsSchema: ColumnSchema[] = aiProfile.columns.map((col) => ({
      name: col.name,
      inferredType: col.semantic_type,
    }));

    const profileSummary: DatasetProfileSummary = {
      statistics: aiProfile.statistics,
      columns: aiProfile.columns,
    };

    if (isMongoActive()) {
      const db = await getMongoDb();
      const now = new Date().toISOString();
      const doc: InternalDatasetRow = {
        id: crypto.randomUUID(),
        owner_id: input.ownerId,
        name: input.name,
        original_filename: input.file.originalname,
        file_format: aiProfile.file_format || format,
        mime_type: input.file.mimetype,
        file_size_bytes: input.file.size,
        file_hash: sha256,
        row_count: aiProfile.statistics.total_records,
        column_count: aiProfile.statistics.total_columns,
        missing_values_count: aiProfile.statistics.missing_values,
        duplicate_rows_count: aiProfile.statistics.duplicate_records,
        numerical_columns_count: aiProfile.statistics.numerical_columns,
        categorical_columns_count: aiProfile.statistics.categorical_columns,
        columns_schema: columnsSchema,
        profile_summary: profileSummary,
        storage_path: input.file.filename,
        status: 'validated',
        description: input.description ?? null,
        created_at: now,
        updated_at: now,
      };
      await db.collection('datasets').insertOne({ ...doc });
      return sanitizeDatasetRow(doc);
    }

    const result = await query<DatasetRecord>(
      `INSERT INTO datasets (
         owner_id, name, original_filename, file_format, mime_type,
         file_size_bytes, file_hash, row_count, column_count,
         missing_values_count, duplicate_rows_count,
         numerical_columns_count, categorical_columns_count,
         columns_schema, profile_summary, storage_path, status, description
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17, $18)
       RETURNING ${PUBLIC_DATASET_COLUMNS}`,
      [
        input.ownerId,
        input.name,
        input.file.originalname,
        aiProfile.file_format || format,
        input.file.mimetype,
        input.file.size,
        sha256,
        aiProfile.statistics.total_records,
        aiProfile.statistics.total_columns,
        aiProfile.statistics.missing_values,
        aiProfile.statistics.duplicate_records,
        aiProfile.statistics.numerical_columns,
        aiProfile.statistics.categorical_columns,
        JSON.stringify(columnsSchema),
        JSON.stringify(profileSummary),
        input.file.filename,
        'validated',
        input.description ?? null,
      ]
    );

    return result.rows[0];
  } catch (err) {
    await safeRemoveFile(input.file.path);
    throw err;
  }
}

export async function getDatasetPreview(
  id: string,
  ownerId: string,
  options: { page?: number; limit?: number; search?: string }
): Promise<AiDatasetPreviewResponse> {
  const record = await fetchDatasetWithAccessCheck(id, ownerId);
  if (!record.storage_path) {
    throw new NotFoundError('Dataset source file is not available for preview.');
  }

  const safePath = resolveSafeUploadPath(record.storage_path);
  return previewDatasetWithAiService(safePath, record.original_filename, record.mime_type, {
    page: Math.max(options.page ?? 1, 1),
    pageSize: Math.min(Math.max(options.limit ?? 25, 1), 100),
    search: options.search,
  });
}

export async function deleteDataset(id: string, ownerId: string): Promise<void> {
  const record = await fetchDatasetWithAccessCheck(id, ownerId);

  if (isMongoActive()) {
    const db = await getMongoDb();
    const res = await db.collection('datasets').deleteOne({ id, owner_id: ownerId });
    if (res.deletedCount === 0) {
      throw new NotFoundError(`Dataset '${id}' was not found.`);
    }
  } else {
    const result = await query<{ id: string }>(
      `DELETE FROM datasets WHERE id = $1 AND owner_id = $2 RETURNING id`,
      [id, ownerId]
    );

    if (result.rows.length === 0) {
      throw new NotFoundError(`Dataset '${id}' was not found.`);
    }
  }

  if (record.storage_path) {
    const safePath = resolveSafeUploadPath(record.storage_path);
    await safeRemoveFile(safePath);
  }
}

export async function getOverviewMetrics(ownerId = 'default-workspace') {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const datasetsCol = db.collection<InternalDatasetRow>('datasets');
    const docs = await datasetsCol
      .find(
        { owner_id: ownerId },
        { projection: { _id: 0, row_count: 1, file_size_bytes: 1, file_format: 1 } }
      )
      .toArray();
    const totalReports = await db.collection('reports').countDocuments({ owner_id: ownerId });

    const countsByFormat = new Map<string, number>();
    let totalRowsProcessed = 0;
    let totalStorageBytes = 0;

    for (const d of docs) {
      totalRowsProcessed += Number(d.row_count ?? 0);
      totalStorageBytes += Number(d.file_size_bytes ?? 0);
      const fmt = (d.file_format || 'unknown').toUpperCase();
      countsByFormat.set(fmt, (countsByFormat.get(fmt) ?? 0) + 1);
    }

    const formatBreakdown = Array.from(countsByFormat.entries())
      .map(([format, count]) => ({ format, count }))
      .sort((a, b) => b.count - a.count);

    return {
      totalDatasets: docs.length,
      totalRowsProcessed,
      totalStorageBytes,
      totalReports,
      formatBreakdown,
    };
  }

  const statsResult = await query<{
    total_datasets: string;
    total_rows: string;
    total_bytes: string;
  }>(
    `SELECT
       COUNT(*)::text AS total_datasets,
       COALESCE(SUM(row_count), 0)::text AS total_rows,
       COALESCE(SUM(file_size_bytes), 0)::text AS total_bytes
     FROM datasets
     WHERE owner_id = $1`,
    [ownerId]
  );

  const reportsResult = await query<{ total_reports: string }>(
    `SELECT COUNT(*)::text AS total_reports FROM reports WHERE owner_id = $1`,
    [ownerId]
  );

  const formatBreakdown = await query<{ file_format: string; count: string }>(
    `SELECT file_format, COUNT(*)::text AS count
     FROM datasets
     WHERE owner_id = $1
     GROUP BY file_format
     ORDER BY COUNT(*) DESC`,
    [ownerId]
  );

  return {
    totalDatasets: Number(statsResult.rows[0]?.total_datasets ?? 0),
    totalRowsProcessed: Number(statsResult.rows[0]?.total_rows ?? 0),
    totalStorageBytes: Number(statsResult.rows[0]?.total_bytes ?? 0),
    totalReports: Number(reportsResult.rows[0]?.total_reports ?? 0),
    formatBreakdown: formatBreakdown.rows.map((row) => ({
      format: row.file_format.toUpperCase(),
      count: Number(row.count),
    })),
  };
}
