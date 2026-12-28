import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { BadRequestError, ForbiddenError } from './AppError.js';

const EXECUTABLE_PREFIXES: Array<Buffer> = [
  Buffer.from([0x4d, 0x5a]), // MZ (Windows PE)
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
  Buffer.from([0xca, 0xfe, 0xba, 0xbe]), // Mach-O
  Buffer.from([0xfe, 0xed, 0xfa, 0xce]),
  Buffer.from([0xfe, 0xed, 0xfa, 0xcf]),
];

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

export async function validateUploadedFileContent(
  filePath: string,
  ext: string
): Promise<{ sha256: string }> {
  const buffer = await fs.readFile(filePath);

  if (buffer.length === 0) {
    throw new BadRequestError('Uploaded file is empty.', { code: 'EMPTY_FILE' });
  }

  for (const prefix of EXECUTABLE_PREFIXES) {
    if (buffer.subarray(0, prefix.length).equals(prefix)) {
      throw new BadRequestError('Executable or binary payloads are not allowed.', {
        code: 'INVALID_FILE_CONTENT',
      });
    }
  }

  if (ext === '.xlsx') {
    if (!buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
      throw new BadRequestError(
        'File extension is .xlsx but file signature does not match a valid Excel OOXML workbook.',
        { code: 'INVALID_FILE_CONTENT' }
      );
    }
  } else if (ext === '.xls') {
    if (!buffer.subarray(0, 4).equals(OLE2_MAGIC)) {
      throw new BadRequestError(
        'File extension is .xls but file signature does not match a valid Excel workbook.',
        { code: 'INVALID_FILE_CONTENT' }
      );
    }
  } else if (ext === '.csv') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
    if (sample.includes(0x00)) {
      throw new BadRequestError(
        'File extension is .csv but binary null bytes were detected.',
        { code: 'INVALID_FILE_CONTENT' }
      );
    }
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { sha256 };
}

export function resolveSafeSubdirPath(
  subdir: string | null,
  storageFilename: string,
  invalidLabel = 'storage file'
): string {
  const baseName = path.basename(storageFilename);
  if (!baseName || baseName !== storageFilename || baseName.includes('..')) {
    throw new ForbiddenError(`Invalid ${invalidLabel} reference.`);
  }

  const rootDir = subdir ? path.resolve(env.uploadDir, subdir) : path.resolve(env.uploadDir);
  const resolved = path.resolve(rootDir, baseName);
  if (!resolved.startsWith(rootDir + path.sep)) {
    throw new ForbiddenError(`Unauthorized ${invalidLabel} path traversal attempt.`);
  }

  return resolved;
}

export function resolveSafeUploadPath(storageFilename: string): string {
  return resolveSafeSubdirPath(null, storageFilename, 'storage file');
}

export async function safeRemoveFile(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      console.warn('[File Cleanup Warning] Failed to remove file cleanly');
    }
  }
}

