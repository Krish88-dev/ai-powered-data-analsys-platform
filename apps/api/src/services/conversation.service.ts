import crypto from 'node:crypto';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/AppError.js';

export interface ConversationSummary {
  id: string;
  dataset_id: string;
  dataset_name: string;
  title: string;
  message_count: number;
  last_message_preview: string | null;
  created_at: string;
  updated_at: string;
}

export interface AiMessageRecord {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  generated_sql: string | null;
  analysis_result: Record<string, unknown>;
  chart_config: Record<string, unknown> | null;
  insights: Record<string, unknown> | null;
  workflow_trace: Array<Record<string, unknown>>;
  status: string;
  created_at: string;
}

export interface ConversationDetail {
  id: string;
  dataset_id: string;
  dataset_name: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: AiMessageRecord[];
}

interface MongoConversationDoc {
  id: string;
  owner_id: string;
  dataset_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export async function createOrVerifyConversation(
  ownerId: string,
  datasetId: string,
  question: string,
  conversationId?: string
): Promise<{ id: string; title: string; isNew: boolean }> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const convCol = db.collection<MongoConversationDoc>('ai_conversations');
    if (conversationId) {
      const existing = await convCol.findOne({ id: conversationId });
      if (!existing) {
        throw new NotFoundError(`Conversation '${conversationId}' was not found.`);
      }
      if (existing.owner_id !== ownerId) {
        throw new ForbiddenError('You do not have permission to access this conversation.');
      }
      if (existing.dataset_id !== datasetId) {
        throw new BadRequestError('Conversation does not belong to the selected dataset.');
      }
      return { id: existing.id, title: existing.title, isNew: false };
    }

    const trimmed = question.trim();
    const title = trimmed.length > 72 ? `${trimmed.slice(0, 69)}...` : trimmed;
    const now = new Date().toISOString();
    const doc: MongoConversationDoc = {
      id: crypto.randomUUID(),
      owner_id: ownerId,
      dataset_id: datasetId,
      title: title || 'New Analysis',
      created_at: now,
      updated_at: now,
    };
    await convCol.insertOne({ ...doc });
    return { id: doc.id, title: doc.title, isNew: true };
  }

  if (conversationId) {
    const existing = await query<{
      id: string;
      owner_id: string;
      dataset_id: string;
      title: string;
    }>(
      `SELECT id, owner_id, dataset_id, title FROM ai_conversations WHERE id = $1`,
      [conversationId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError(`Conversation '${conversationId}' was not found.`);
    }
    if (existing.rows[0].owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to access this conversation.');
    }
    if (existing.rows[0].dataset_id !== datasetId) {
      throw new BadRequestError('Conversation does not belong to the selected dataset.');
    }
    return { id: existing.rows[0].id, title: existing.rows[0].title, isNew: false };
  }

  const trimmed = question.trim();
  const title = trimmed.length > 72 ? `${trimmed.slice(0, 69)}...` : trimmed;
  const created = await query<{ id: string; title: string }>(
    `INSERT INTO ai_conversations (owner_id, dataset_id, title)
     VALUES ($1, $2, $3)
     RETURNING id, title`,
    [ownerId, datasetId, title || 'New Analysis']
  );

  return { id: created.rows[0].id, title: created.rows[0].title, isNew: true };
}

export async function getRecentHistoryTurns(
  conversationId: string,
  limit = 6
): Promise<Array<{ role: 'user' | 'assistant'; content: string; generated_sql: string | null }>> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const docs = await db
      .collection<AiMessageRecord>('ai_messages')
      .find({ conversation_id: conversationId }, { projection: { _id: 0, role: 1, content: 1, generated_sql: 1 } })
      .sort({ created_at: -1 })
      .limit(limit)
      .toArray();
    return docs.reverse().map((d) => ({
      role: d.role,
      content: d.content,
      generated_sql: d.generated_sql ?? null,
    }));
  }

  const result = await query<{
    role: 'user' | 'assistant';
    content: string;
    generated_sql: string | null;
  }>(
    `SELECT role, content, generated_sql
     FROM ai_messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [conversationId, limit]
  );

  return result.rows.reverse();
}

export async function saveUserMessage(
  conversationId: string,
  content: string
): Promise<AiMessageRecord> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const now = new Date().toISOString();
    const doc: AiMessageRecord = {
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      role: 'user',
      content,
      generated_sql: null,
      analysis_result: {},
      chart_config: null,
      insights: null,
      workflow_trace: [],
      status: 'completed',
      created_at: now,
    };
    await db.collection('ai_messages').insertOne({ ...doc });
    await db.collection('ai_conversations').updateOne(
      { id: conversationId },
      { $set: { updated_at: now } }
    );
    return doc;
  }

  const res = await query<AiMessageRecord>(
    `INSERT INTO ai_messages (conversation_id, role, content, status)
     VALUES ($1, 'user', $2, 'completed')
     RETURNING id, conversation_id, role, content, generated_sql, analysis_result,
               chart_config, insights, workflow_trace, status, created_at`,
    [conversationId, content]
  );
  await query(`UPDATE ai_conversations SET updated_at = NOW() WHERE id = $1`, [conversationId]);
  return res.rows[0];
}

export async function saveAssistantMessage(
  conversationId: string,
  payload: {
    content: string;
    generated_sql?: string | null;
    analysis_result?: Record<string, unknown>;
    chart_config?: Record<string, unknown> | null;
    insights?: Record<string, unknown> | null;
    workflow_trace?: Array<Record<string, unknown>>;
    status?: string;
  }
): Promise<AiMessageRecord> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const now = new Date().toISOString();
    const doc: AiMessageRecord = {
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      role: 'assistant',
      content: payload.content,
      generated_sql: payload.generated_sql ?? null,
      analysis_result: payload.analysis_result ?? {},
      chart_config: payload.chart_config ?? null,
      insights: payload.insights ?? null,
      workflow_trace: payload.workflow_trace ?? [],
      status: payload.status ?? 'completed',
      created_at: now,
    };
    await db.collection('ai_messages').insertOne({ ...doc });
    await db.collection('ai_conversations').updateOne(
      { id: conversationId },
      { $set: { updated_at: now } }
    );
    return doc;
  }

  const res = await query<AiMessageRecord>(
    `INSERT INTO ai_messages (
       conversation_id, role, content, generated_sql,
       analysis_result, chart_config, insights, workflow_trace, status
     )
     VALUES ($1, 'assistant', $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8)
     RETURNING id, conversation_id, role, content, generated_sql, analysis_result,
               chart_config, insights, workflow_trace, status, created_at`,
    [
      conversationId,
      payload.content,
      payload.generated_sql ?? null,
      JSON.stringify(payload.analysis_result ?? {}),
      payload.chart_config ? JSON.stringify(payload.chart_config) : null,
      payload.insights ? JSON.stringify(payload.insights) : null,
      JSON.stringify(payload.workflow_trace ?? []),
      payload.status ?? 'completed',
    ]
  );
  await query(`UPDATE ai_conversations SET updated_at = NOW() WHERE id = $1`, [conversationId]);
  return res.rows[0];
}

export async function listConversationHistory(
  ownerId: string,
  datasetId?: string,
  limit = 25
): Promise<ConversationSummary[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 100);

  if (isMongoActive()) {
    const db = await getMongoDb();
    const filter: Record<string, unknown> = { owner_id: ownerId };
    if (datasetId) filter.dataset_id = datasetId;

    const convs = await db
      .collection<MongoConversationDoc>('ai_conversations')
      .find(filter, { projection: { _id: 0 } })
      .sort({ updated_at: -1 })
      .limit(safeLimit)
      .toArray();

    const datasetIds = Array.from(new Set(convs.map((c) => c.dataset_id)));
    const datasets = await db
      .collection<{ id: string; name: string }>('datasets')
      .find({ id: { $in: datasetIds } }, { projection: { _id: 0, id: 1, name: 1 } })
      .toArray();
    const dsNameMap = new Map(datasets.map((d) => [d.id, d.name]));

    const summaries: ConversationSummary[] = [];
    for (const c of convs) {
      const msgCount = await db
        .collection('ai_messages')
        .countDocuments({ conversation_id: c.id });
      const latestMsg = await db
        .collection<AiMessageRecord>('ai_messages')
        .findOne({ conversation_id: c.id }, { sort: { created_at: -1 } });

      summaries.push({
        id: c.id,
        dataset_id: c.dataset_id,
        dataset_name: dsNameMap.get(c.dataset_id) || 'Dataset',
        title: c.title,
        message_count: msgCount,
        last_message_preview: latestMsg?.content ?? null,
        created_at: c.created_at,
        updated_at: c.updated_at,
      });
    }
    return summaries;
  }

  const values: unknown[] = [ownerId];
  let datasetFilter = '';

  if (datasetId) {
    values.push(datasetId);
    datasetFilter = `AND c.dataset_id = $${values.length}`;
  }

  values.push(safeLimit);
  const result = await query<ConversationSummary>(
    `SELECT c.id, c.dataset_id, d.name AS dataset_name, c.title,
            COUNT(m.id)::int AS message_count,
            MAX(m.content) AS last_message_preview,
            c.created_at, c.updated_at
     FROM ai_conversations c
     JOIN datasets d ON d.id = c.dataset_id
     LEFT JOIN ai_messages m ON m.conversation_id = c.id
     WHERE c.owner_id = $1 ${datasetFilter}
     GROUP BY c.id, c.dataset_id, d.name, c.title, c.created_at, c.updated_at
     ORDER BY c.updated_at DESC
     LIMIT $${values.length}`,
    values
  );

  return result.rows;
}

export async function getConversationDetail(
  id: string,
  ownerId: string
): Promise<ConversationDetail> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const conv = await db
      .collection<MongoConversationDoc>('ai_conversations')
      .findOne({ id }, { projection: { _id: 0 } });
    if (!conv) {
      throw new NotFoundError(`Conversation '${id}' was not found.`);
    }
    if (conv.owner_id !== ownerId) {
      throw new ForbiddenError('You do not have permission to view this conversation.');
    }

    const ds = await db
      .collection<{ name: string }>('datasets')
      .findOne({ id: conv.dataset_id }, { projection: { _id: 0, name: 1 } });

    const messages = await db
      .collection<AiMessageRecord>('ai_messages')
      .find({ conversation_id: id }, { projection: { _id: 0 } })
      .sort({ created_at: 1 })
      .toArray();

    return {
      id: conv.id,
      dataset_id: conv.dataset_id,
      dataset_name: ds?.name || 'Dataset',
      title: conv.title,
      created_at: conv.created_at,
      updated_at: conv.updated_at,
      messages,
    };
  }

  const convRes = await query<{
    id: string;
    owner_id: string;
    dataset_id: string;
    dataset_name: string;
    title: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT c.id, c.owner_id, c.dataset_id, d.name AS dataset_name, c.title, c.created_at, c.updated_at
     FROM ai_conversations c
     JOIN datasets d ON d.id = c.dataset_id
     WHERE c.id = $1`,
    [id]
  );

  if (convRes.rows.length === 0) {
    throw new NotFoundError(`Conversation '${id}' was not found.`);
  }

  const conv = convRes.rows[0];
  if (conv.owner_id !== ownerId) {
    throw new ForbiddenError('You do not have permission to view this conversation.');
  }

  const msgsRes = await query<AiMessageRecord>(
    `SELECT id, conversation_id, role, content, generated_sql, analysis_result,
            chart_config, insights, workflow_trace, status, created_at
     FROM ai_messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC`,
    [id]
  );

  return {
    id: conv.id,
    dataset_id: conv.dataset_id,
    dataset_name: conv.dataset_name,
    title: conv.title,
    created_at: conv.created_at,
    updated_at: conv.updated_at,
    messages: msgsRes.rows,
  };
}
