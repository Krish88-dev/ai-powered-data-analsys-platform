import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../utils/AppError.js';
import { safeRemoveFile } from '../utils/fileSecurity.js';
import { getAuthorizedDatasetFile } from './dataset.service.js';

export interface ReportRecord {
  id: string;
  title: string;
  dataset_id: string | null;
  report_type: string;
  status: string;
  summary: string | null;
  metrics_snapshot: Record<string, unknown>;
  has_pdf?: boolean;
  created_at: string;
  updated_at: string;
}

interface InternalReportRow extends ReportRecord {
  owner_id: string;
  pdf_filename: string | null;
}

function getReportsDir(): string {
  return path.resolve(env.uploadDir, 'reports');
}

function resolveSafeReportPath(filename: string): string {
  const baseName = path.basename(filename);
  if (!baseName || baseName !== filename || baseName.includes('..')) {
    throw new ForbiddenError('Invalid PDF report reference.');
  }
  const dir = getReportsDir();
  const resolved = path.resolve(dir, baseName);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new ForbiddenError('Unauthorized report path traversal attempt.');
  }
  return resolved;
}

export async function listReports(ownerId = 'default-workspace', limit = 20, offset = 0) {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const safeOffset = Math.max(offset, 0);

  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection<InternalReportRow>('reports');
    const total = await col.countDocuments({ owner_id: ownerId });
    const docs = await col
      .find({ owner_id: ownerId }, { projection: { _id: 0 } })
      .sort({ created_at: -1 })
      .skip(safeOffset)
      .limit(safeLimit)
      .toArray();
    const items: ReportRecord[] = docs.map(({ owner_id: _o, pdf_filename, ...rest }) => ({
      ...rest,
      has_pdf: Boolean(pdf_filename),
    }));
    return { items, total, limit: safeLimit, offset: safeOffset };
  }

  const countResult = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM reports WHERE owner_id = $1`,
    [ownerId]
  );

  const result = await query<InternalReportRow>(
    `SELECT id, owner_id, title, dataset_id, report_type, status, summary,
            metrics_snapshot, pdf_filename, created_at, updated_at
     FROM reports
     WHERE owner_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [ownerId, safeLimit, safeOffset]
  );

  const items: ReportRecord[] = result.rows.map(({ owner_id: _o, pdf_filename, ...rest }) => ({
    ...rest,
    has_pdf: Boolean(pdf_filename),
  }));

  return {
    items,
    total: Number(countResult.rows[0]?.count ?? 0),
    limit: safeLimit,
    offset: safeOffset,
  };
}

export async function getReportById(id: string, ownerId = 'default-workspace'): Promise<ReportRecord> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const row = await db
      .collection<InternalReportRow>('reports')
      .findOne({ id }, { projection: { _id: 0 } });
    if (!row) throw new NotFoundError(`Report '${id}' was not found.`);
    if (row.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to view this report.');
    }
    const { owner_id: _o, pdf_filename, ...rest } = row;
    return { ...rest, has_pdf: Boolean(pdf_filename) };
  }

  const result = await query<InternalReportRow>(
    `SELECT id, owner_id, title, dataset_id, report_type, status, summary,
            metrics_snapshot, pdf_filename, created_at, updated_at
     FROM reports
     WHERE id = $1`,
    [id]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError(`Report '${id}' was not found.`);
  }

  const row = result.rows[0];
  if (row.owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to view this report.');
  }

  const { owner_id: _o, pdf_filename, ...rest } = row;
  return { ...rest, has_pdf: Boolean(pdf_filename) };
}

export async function generatePdfReport(input: {
  ownerId: string;
  datasetId: string;
  title?: string;
  targetColumn?: string;
  aiInsights?: Record<string, unknown>;
}): Promise<ReportRecord> {
  const dataset = await getAuthorizedDatasetFile(input.datasetId, input.ownerId);
  const fileBuffer = await fs.readFile(dataset.filePath);

  const formData = new FormData();
  formData.append(
    'file',
    new Blob([fileBuffer], { type: dataset.mimeType || 'application/octet-stream' }),
    dataset.originalFilename
  );
  formData.append('dataset_name', dataset.name);
  if (input.title) formData.append('report_title', input.title);
  if (input.targetColumn) formData.append('target_column', input.targetColumn);
  if (input.aiInsights) formData.append('ai_insights', JSON.stringify(input.aiInsights));

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(`${env.aiServiceUrl}/api/v1/reports/pdf`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new ServiceUnavailableError('FastAPI service is unreachable for PDF generation.');
  }

  if (!upstream.ok) {
    throw new AppError(
      `PDF report generation failed (HTTP ${upstream.status}).`,
      upstream.status >= 400 ? upstream.status : 502,
      'PDF_GENERATION_FAILED'
    );
  }

  const pdfArrayBuffer = await upstream.arrayBuffer();
  const pdfBuffer = Buffer.from(pdfArrayBuffer);
  const metaHeader = upstream.headers.get('x-report-metadata');
  let metadata: Record<string, unknown> = {};
  if (metaHeader) {
    try {
      metadata = JSON.parse(metaHeader) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  }

  const reportsDir = getReportsDir();
  await fs.mkdir(reportsDir, { recursive: true });
  const pdfFilename = `${Date.now()}-${crypto.randomUUID()}.pdf`;
  const pdfPath = resolveSafeReportPath(pdfFilename);
  await fs.writeFile(pdfPath, pdfBuffer);

  const finalTitle =
    input.title ||
    (typeof metadata.title === 'string' ? metadata.title : `Analytical Report: ${dataset.name}`);
  const summary = `PDF analytical report generated for "${dataset.name}" (${pdfBuffer.length} bytes).`;

  if (isMongoActive()) {
    const db = await getMongoDb();
    const now = new Date().toISOString();
    const doc: InternalReportRow = {
      id: crypto.randomUUID(),
      owner_id: input.ownerId,
      title: finalTitle,
      dataset_id: dataset.id,
      report_type: 'executive_pdf',
      status: 'ready',
      summary,
      metrics_snapshot: metadata,
      pdf_filename: pdfFilename,
      created_at: now,
      updated_at: now,
    };
    await db.collection('reports').insertOne({ ...doc });
    const { owner_id: _o, pdf_filename, ...rest } = doc;
    return { ...rest, has_pdf: Boolean(pdf_filename) };
  }

  const inserted = await query<InternalReportRow>(
    `INSERT INTO reports (
       owner_id, title, dataset_id, report_type, status, summary, metrics_snapshot, pdf_filename
     )
     VALUES ($1, $2, $3, 'executive_pdf', 'ready', $4, $5::jsonb, $6)
     RETURNING id, owner_id, title, dataset_id, report_type, status, summary,
               metrics_snapshot, pdf_filename, created_at, updated_at`,
    [input.ownerId, finalTitle, dataset.id, summary, JSON.stringify(metadata), pdfFilename]
  );

  const { owner_id: _o, pdf_filename, ...rest } = inserted.rows[0];
  return { ...rest, has_pdf: Boolean(pdf_filename) };
}

export async function getReportPdfFile(
  id: string,
  ownerId: string
): Promise<{ filePath: string; title: string }> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const row = await db
      .collection<InternalReportRow>('reports')
      .findOne({ id }, { projection: { _id: 0 } });
    if (!row) throw new NotFoundError(`Report '${id}' was not found.`);
    if (row.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to download this report.');
    }
    if (!row.pdf_filename) {
      throw new NotFoundError('No PDF file is attached to this report.');
    }
    return {
      filePath: resolveSafeReportPath(row.pdf_filename),
      title: row.title,
    };
  }

  const result = await query<InternalReportRow>(
    `SELECT id, owner_id, title, pdf_filename FROM reports WHERE id = $1`,
    [id]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError(`Report '${id}' was not found.`);
  }
  const row = result.rows[0];
  if (row.owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to download this report.');
  }
  if (!row.pdf_filename) {
    throw new NotFoundError('No PDF file is attached to this report.');
  }

  return {
    filePath: resolveSafeReportPath(row.pdf_filename),
    title: row.title,
  };
}

export async function deleteReport(id: string, ownerId: string): Promise<void> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection<InternalReportRow>('reports');
    const row = await col.findOne({ id }, { projection: { _id: 0 } });
    if (!row) throw new NotFoundError(`Report '${id}' was not found.`);
    if (row.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to delete this report.');
    }
    await col.deleteOne({ id, owner_id: ownerId });
    if (row.pdf_filename) {
      await safeRemoveFile(resolveSafeReportPath(row.pdf_filename));
    }
    return;
  }

  const result = await query<InternalReportRow>(
    `SELECT id, owner_id, pdf_filename FROM reports WHERE id = $1`,
    [id]
  );
  if (result.rows.length === 0) {
    throw new NotFoundError(`Report '${id}' was not found.`);
  }
  if (result.rows[0].owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to delete this report.');
  }

  await query(`DELETE FROM reports WHERE id = $1 AND owner_id = $2`, [id, ownerId]);

  if (result.rows[0].pdf_filename) {
    await safeRemoveFile(resolveSafeReportPath(result.rows[0].pdf_filename));
  }
}
