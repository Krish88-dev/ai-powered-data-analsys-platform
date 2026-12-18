import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from '../utils/AppError.js';

export type UserRole = 'admin' | 'analyst' | 'viewer';

export interface PublicUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

interface InternalUserRow extends PublicUser {
  password_hash: string;
  updated_at?: string;
}

interface MongoRefreshTokenDoc {
  id: string;
  user_id: string;
  token_hash: string;
  family_id: string;
  revoked_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  role: UserRole;
  type: 'access';
}

interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  jti: string;
  type: 'refresh';
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function signAccessToken(user: PublicUser): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    fullName: user.full_name,
    role: user.role,
    type: 'access',
  };
  return jwt.sign(payload, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

async function issueTokenPair(user: PublicUser, existingFamilyId?: string) {
  const familyId = existingFamilyId || crypto.randomUUID();
  const jti = crypto.randomUUID();

  const refreshPayload: RefreshTokenPayload = {
    sub: user.id,
    familyId,
    jti,
    type: 'refresh',
  };

  const refreshToken = jwt.sign(refreshPayload, env.jwtRefreshSecret, {
    expiresIn: `${env.jwtRefreshExpiresDays}d`,
  });

  const expiresAt = new Date(
    Date.now() + env.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000
  ).toISOString();

  if (isMongoActive()) {
    const db = await getMongoDb();
    await db.collection<MongoRefreshTokenDoc>('refresh_tokens').insertOne({
      id: crypto.randomUUID(),
      user_id: user.id,
      token_hash: sha256(refreshToken),
      family_id: familyId,
      revoked_at: null,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    });
  } else {
    await query(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [user.id, sha256(refreshToken), familyId, expiresAt]
    );
  }

  const accessToken = signAccessToken(user);
  return { accessToken, refreshToken, expiresIn: env.jwtAccessExpiresIn };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as AccessTokenPayload;
    if (decoded.type !== 'access' || !decoded.sub) {
      throw new UnauthorizedError('Invalid access token type.');
    }
    return decoded;
  } catch {
    throw new UnauthorizedError('Invalid or expired access token.');
  }
}

export async function registerUser(input: {
  email: string;
  fullName: string;
  password: string;
}) {
  const normalizedEmail = input.email.trim().toLowerCase();

  if (isMongoActive()) {
    const db = await getMongoDb();
    const usersCol = db.collection<InternalUserRow>('users');
    const existing = await usersCol.findOne({ email: normalizedEmail });
    if (existing) {
      throw new BadRequestError('An account with this email already exists.');
    }
    const count = await usersCol.countDocuments();
    const role: UserRole = count === 0 ? 'admin' : 'analyst';
    const now = new Date().toISOString();
    const userDoc: InternalUserRow = {
      id: crypto.randomUUID(),
      email: normalizedEmail,
      full_name: input.fullName.trim(),
      password_hash: hashPassword(input.password),
      role,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    await usersCol.insertOne({ ...userDoc });
    const { password_hash: _h, updated_at: _u, ...publicUser } = userDoc;
    const tokens = await issueTokenPair(publicUser);
    return { user: publicUser, ...tokens };
  }

  const existing = await query<{ id: string }>(
    `SELECT id FROM users WHERE email = $1`,
    [normalizedEmail]
  );
  if (existing.rows.length > 0) {
    throw new BadRequestError('An account with this email already exists.');
  }

  const countRes = await query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
  const isFirstUser = Number(countRes.rows[0]?.count ?? 0) === 0;
  const role: UserRole = isFirstUser ? 'admin' : 'analyst';

  const passwordHash = hashPassword(input.password);
  const created = await query<PublicUser>(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, email, full_name, role, is_active, created_at`,
    [normalizedEmail, input.fullName.trim(), passwordHash, role]
  );

  const user = created.rows[0];
  const tokens = await issueTokenPair(user);

  return { user, ...tokens };
}

export async function loginUser(input: { email: string; password: string }) {
  const normalizedEmail = input.email.trim().toLowerCase();

  if (isMongoActive()) {
    const db = await getMongoDb();
    const row = await db
      .collection<InternalUserRow>('users')
      .findOne({ email: normalizedEmail }, { projection: { _id: 0 } });
    if (!row) {
      throw new UnauthorizedError('Invalid email or password.');
    }
    if (!row.is_active) {
      throw new UnauthorizedError('This user account is deactivated.');
    }
    if (!verifyPassword(input.password, row.password_hash)) {
      throw new UnauthorizedError('Invalid email or password.');
    }
    const { password_hash: _h, updated_at: _u, ...user } = row;
    const tokens = await issueTokenPair(user);
    return { user, ...tokens };
  }

  const res = await query<InternalUserRow>(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at
     FROM users
     WHERE email = $1`,
    [normalizedEmail]
  );

  if (res.rows.length === 0) {
    throw new UnauthorizedError('Invalid email or password.');
  }

  const row = res.rows[0];
  if (!row.is_active) {
    throw new UnauthorizedError('This user account is deactivated.');
  }

  if (!verifyPassword(input.password, row.password_hash)) {
    throw new UnauthorizedError('Invalid email or password.');
  }

  const { password_hash: _hash, ...user } = row;
  const tokens = await issueTokenPair(user);
  return { user, ...tokens };
}

export async function refreshSession(refreshToken: string) {
  let decoded: RefreshTokenPayload;
  try {
    decoded = jwt.verify(refreshToken, env.jwtRefreshSecret) as RefreshTokenPayload;
    if (decoded.type !== 'refresh' || !decoded.sub || !decoded.familyId) {
      throw new Error('Invalid refresh token');
    }
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token.');
  }

  const tokenHash = sha256(refreshToken);

  if (isMongoActive()) {
    const db = await getMongoDb();
    const tokensCol = db.collection<MongoRefreshTokenDoc>('refresh_tokens');
    const stored = await tokensCol.findOne({ token_hash: tokenHash });
    if (!stored) {
      throw new UnauthorizedError('Refresh token is not recognized.');
    }
    if (stored.revoked_at !== null) {
      await tokensCol.updateMany(
        { family_id: stored.family_id, revoked_at: null },
        { $set: { revoked_at: new Date().toISOString() } }
      );
      throw new UnauthorizedError(
        'Refresh token reuse detected. All sessions in this family have been revoked.'
      );
    }
    if (new Date(stored.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token has expired.');
    }
    await tokensCol.updateOne(
      { id: stored.id },
      { $set: { revoked_at: new Date().toISOString() } }
    );
    const userDoc = await db
      .collection<InternalUserRow>('users')
      .findOne({ id: stored.user_id }, { projection: { _id: 0, password_hash: 0, updated_at: 0 } });
    if (!userDoc || !userDoc.is_active) {
      throw new UnauthorizedError('User account not found or inactive.');
    }
    const tokens = await issueTokenPair(userDoc, stored.family_id);
    return { user: userDoc, ...tokens };
  }

  const tokenRes = await query<{
    id: string;
    user_id: string;
    family_id: string;
    revoked_at: string | null;
    expires_at: string;
  }>(
    `SELECT id, user_id, family_id, revoked_at, expires_at
     FROM refresh_tokens
     WHERE token_hash = $1`,
    [tokenHash]
  );

  if (tokenRes.rows.length === 0) {
    throw new UnauthorizedError('Refresh token is not recognized.');
  }

  const stored = tokenRes.rows[0];

  if (stored.revoked_at !== null) {
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`,
      [stored.family_id]
    );
    throw new UnauthorizedError(
      'Refresh token reuse detected. All sessions in this family have been revoked.'
    );
  }

  if (new Date(stored.expires_at).getTime() <= Date.now()) {
    throw new UnauthorizedError('Refresh token has expired.');
  }

  await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [stored.id]);

  const userRes = await query<PublicUser>(
    `SELECT id, email, full_name, role, is_active, created_at
     FROM users WHERE id = $1`,
    [stored.user_id]
  );
  if (userRes.rows.length === 0 || !userRes.rows[0].is_active) {
    throw new UnauthorizedError('User account not found or inactive.');
  }

  const user = userRes.rows[0];
  const tokens = await issueTokenPair(user, stored.family_id);
  return { user, ...tokens };
}

export async function logoutSession(refreshToken?: string): Promise<void> {
  if (!refreshToken) return;
  if (isMongoActive()) {
    const db = await getMongoDb();
    await db.collection('refresh_tokens').updateOne(
      { token_hash: sha256(refreshToken), revoked_at: null },
      { $set: { revoked_at: new Date().toISOString() } }
    );
    return;
  }
  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [sha256(refreshToken)]
  );
}

export async function getUserById(userId: string): Promise<PublicUser> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const doc = await db
      .collection<PublicUser>('users')
      .findOne({ id: userId }, { projection: { _id: 0, password_hash: 0, updated_at: 0 } });
    if (!doc) throw new NotFoundError('User not found.');
    return doc;
  }
  const res = await query<PublicUser>(
    `SELECT id, email, full_name, role, is_active, created_at
     FROM users WHERE id = $1`,
    [userId]
  );
  if (res.rows.length === 0) {
    throw new NotFoundError('User not found.');
  }
  return res.rows[0];
}

export async function listUsers(): Promise<PublicUser[]> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    return db
      .collection<PublicUser>('users')
      .find({}, { projection: { _id: 0, password_hash: 0, updated_at: 0 } })
      .sort({ created_at: -1 })
      .toArray();
  }
  const res = await query<PublicUser>(
    `SELECT id, email, full_name, role, is_active, created_at
     FROM users
     ORDER BY created_at DESC`
  );
  return res.rows;
}

export async function updateUserRole(userId: string, role: UserRole): Promise<PublicUser> {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const updated = await db.collection<InternalUserRow>('users').findOneAndUpdate(
      { id: userId },
      { $set: { role, updated_at: new Date().toISOString() } },
      { returnDocument: 'after', projection: { _id: 0, password_hash: 0, updated_at: 0 } }
    );
    if (!updated) throw new NotFoundError('User not found.');
    return updated;
  }
  const res = await query<PublicUser>(
    `UPDATE users SET role = $1 WHERE id = $2
     RETURNING id, email, full_name, role, is_active, created_at`,
    [role, userId]
  );
  if (res.rows.length === 0) {
    throw new NotFoundError('User not found.');
  }
  return res.rows[0];
}
