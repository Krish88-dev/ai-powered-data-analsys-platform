import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { env } from '../config/env.js';
import { BadRequestError } from '../utils/AppError.js';

const ALLOWED_EXTENSIONS = new Set(['.csv', '.xlsx', '.xls']);

fs.mkdirSync(env.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(env.uploadDir, { recursive: true });
    cb(null, env.uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, safeName);
  },
});

export const datasetUploadMiddleware = multer({
  storage,
  limits: {
    fileSize: env.maxUploadSizeBytes,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new BadRequestError(
          `Unsupported file format '${ext || 'unknown'}'. Allowed formats: ${Array.from(ALLOWED_EXTENSIONS).join(', ')}`
        )
      );
      return;
    }
    cb(null, true);
  },
});
