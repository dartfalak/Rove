import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function normalizeSupabaseConnectionUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  // If extra whitespace-separated text (e.g. another env key) was appended after the DB path, keep only the URI
  const slashIdx = trimmed.indexOf('/', trimmed.indexOf('://') + 3);
  if (slashIdx !== -1) {
    const beforePath = trimmed.slice(0, slashIdx);
    const pathAndQuery = trimmed.slice(slashIdx).split(/\s+/)[0];
    return `${beforePath}${pathAndQuery}`;
  }
  return trimmed.split(/\s+/)[0];
}

function buildSupabasePoolConfig(): PoolConfig {
  const rawEnv = process.env.DATABASE_URL || process.env.DIRECT_URL || '';
  const rawUrl = normalizeSupabaseConnectionUrl(rawEnv);
  if (!rawUrl) {
    throw new Error(
      'Missing DATABASE_URL (or DIRECT_URL) environment variable for Supabase PostgreSQL connection.'
    );
  }

  let host = '';
  let port = 5432;
  let user = 'postgres';
  let password = '';
  let database = 'postgres';
  let sslMode: string | null = null;

  try {
    const parsed = new URL(rawUrl);
    host = parsed.hostname;
    port = Number(parsed.port || 5432);
    user = safeDecode(parsed.username || 'postgres');
    password = safeDecode(parsed.password || '');
    database = safeDecode(parsed.pathname.replace(/^\//, '')).split(/\s+/)[0] || 'postgres';
    sslMode = parsed.searchParams.get('sslmode');
  } catch {
    // Fallback parser in case password contains unencoded reserved URI characters
    const match = rawUrl.match(
      /^postgres(?:ql)?:\/\/([^:]+):(.+)@([^:/?]+)(?::(\d+))?\/([^?]+)(?:\?(.*))?$/
    );
    if (!match) {
      throw new Error('Invalid DATABASE_URL / DIRECT_URL format.');
    }
    user = safeDecode(match[1]);
    password = safeDecode(match[2]);
    host = match[3];
    port = Number(match[4] || 5432);
    database = safeDecode(match[5] || 'postgres').split(/\s+/)[0] || 'postgres';
    if (match[6]) {
      const params = new URLSearchParams(match[6]);
      sslMode = params.get('sslmode');
    }
  }

  return {
    host,
    port,
    user,
    password,
    database,
    ssl:
      sslMode === 'verify-full'
        ? { rejectUnauthorized: true }
        : { rejectUnauthorized: false },
    max: 10,
    connectionTimeoutMillis: 15000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildSupabasePoolConfig());

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle Supabase PostgreSQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
