import { getExperimentPostgresClient } from "@/lib/experiment-db";
import { getSqliteDb } from "@/lib/sqlite-db";
import type { ModelProvider } from "@/lib/contracts";
import type {
  DeterministicCotMode,
  PublicDeterministicEntry,
  PublicDeterministicMemoryRow,
} from "@/lib/public-deterministic";

export type DeterministicV2SuiteMode = "full" | "quick";
export type DeterministicV2RunStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";

export interface DeterministicV2LiveTallies {
  mmluDone: number;
  mmluTotal: number;
  mmluWins: number;
  mathDone: number;
  mathTotal: number;
  mathWins: number;
  secDone: number;
  secTotal: number;
  secWins: number;
  avgDecodeTokPerSec: number | null;
  avgPrefillTokPerSec: number | null;
  avgTtftVisibleMs: number | null;
  vramUsedGib: number | null;
}

export interface DeterministicV2RunSummary {
  live: DeterministicV2LiveTallies;
  entry?: PublicDeterministicEntry;
  memory?: PublicDeterministicMemoryRow;
}

export interface DeterministicV2RunRecord {
  id: string;
  modelName: string;
  label: string;
  family: string;
  quantization: string;
  provider: ModelProvider;
  providerUrl: string;
  cot: DeterministicCotMode;
  suiteMode: DeterministicV2SuiteMode;
  maxTokens: number;
  status: DeterministicV2RunStatus;
  totalCases: number;
  completedCases: number;
  currentSuite: string | null;
  currentCaseId: string | null;
  publishToPublic: boolean;
  summary: DeterministicV2RunSummary | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  finishedAt: string | null;
}

async function ensurePostgresTable() {
  const sql = getExperimentPostgresClient();
  if (!sql) return null;
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS deterministic_v2_runs (
      id UUID PRIMARY KEY,
      model_name VARCHAR(255) NOT NULL,
      label VARCHAR(255) NOT NULL,
      family VARCHAR(64) NOT NULL,
      quantization VARCHAR(64) NOT NULL,
      provider VARCHAR(32) NOT NULL,
      provider_url TEXT NOT NULL,
      cot VARCHAR(8) NOT NULL,
      suite_mode VARCHAR(16) NOT NULL,
      max_tokens INTEGER NOT NULL,
      status VARCHAR(24) NOT NULL,
      total_cases INTEGER NOT NULL,
      completed_cases INTEGER NOT NULL DEFAULT 0,
      current_suite VARCHAR(64),
      current_case_id VARCHAR(255),
      publish_to_public BOOLEAN NOT NULL DEFAULT TRUE,
      summary_json JSONB,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finished_at TIMESTAMPTZ
    )
  `);
  await sql.unsafe(`
    CREATE INDEX IF NOT EXISTS deterministic_v2_runs_created_idx
      ON deterministic_v2_runs (created_at DESC)
  `);
  await sql.unsafe(`
    CREATE INDEX IF NOT EXISTS deterministic_v2_runs_public_idx
      ON deterministic_v2_runs (status, publish_to_public, finished_at DESC)
  `);
  return sql;
}

function ensureSqliteTable() {
  const db = getSqliteDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS deterministic_v2_runs (
      id TEXT PRIMARY KEY,
      model_name TEXT NOT NULL,
      label TEXT NOT NULL,
      family TEXT NOT NULL,
      quantization TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_url TEXT NOT NULL,
      cot TEXT NOT NULL,
      suite_mode TEXT NOT NULL,
      max_tokens INTEGER NOT NULL,
      status TEXT NOT NULL,
      total_cases INTEGER NOT NULL,
      completed_cases INTEGER NOT NULL DEFAULT 0,
      current_suite TEXT,
      current_case_id TEXT,
      publish_to_public INTEGER NOT NULL DEFAULT 1,
      summary_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS deterministic_v2_runs_created_idx
      ON deterministic_v2_runs (created_at DESC);
    CREATE INDEX IF NOT EXISTS deterministic_v2_runs_public_idx
      ON deterministic_v2_runs (status, publish_to_public, finished_at DESC);
  `);
  return db;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNullableIso(value: unknown): string | null {
  if (value == null) return null;
  return toIso(value);
}

function parseSummary(raw: unknown): DeterministicV2RunSummary | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as DeterministicV2RunSummary;
    } catch {
      return null;
    }
  }
  return raw as DeterministicV2RunSummary;
}

function mapRow(row: Record<string, unknown>): DeterministicV2RunRecord {
  return {
    id: String(row.id),
    modelName: String(row.model_name),
    label: String(row.label),
    family: String(row.family),
    quantization: String(row.quantization),
    provider: String(row.provider) as ModelProvider,
    providerUrl: String(row.provider_url),
    cot: String(row.cot) === "ON" ? "ON" : "OFF",
    suiteMode: String(row.suite_mode) === "quick" ? "quick" : "full",
    maxTokens: Number(row.max_tokens),
    status: String(row.status) as DeterministicV2RunStatus,
    totalCases: Number(row.total_cases),
    completedCases: Number(row.completed_cases ?? 0),
    currentSuite: row.current_suite != null ? String(row.current_suite) : null,
    currentCaseId: row.current_case_id != null ? String(row.current_case_id) : null,
    publishToPublic: Boolean(row.publish_to_public),
    summary: parseSummary(row.summary_json),
    errorMessage: row.error_message != null ? String(row.error_message) : null,
    createdAt: toIso(row.created_at),
    startedAt: toNullableIso(row.started_at),
    updatedAt: toIso(row.updated_at),
    finishedAt: toNullableIso(row.finished_at),
  };
}

export async function createDeterministicV2Run(record: DeterministicV2RunRecord): Promise<DeterministicV2RunRecord> {
  const sql = await ensurePostgresTable();
  if (sql) {
    await sql`
      INSERT INTO deterministic_v2_runs (
        id, model_name, label, family, quantization, provider, provider_url,
        cot, suite_mode, max_tokens, status, total_cases, completed_cases,
        current_suite, current_case_id, publish_to_public, summary_json,
        error_message, created_at, started_at, updated_at, finished_at
      ) VALUES (
        ${record.id}, ${record.modelName}, ${record.label}, ${record.family}, ${record.quantization},
        ${record.provider}, ${record.providerUrl}, ${record.cot}, ${record.suiteMode}, ${record.maxTokens},
        ${record.status}, ${record.totalCases}, ${record.completedCases}, ${record.currentSuite},
        ${record.currentCaseId}, ${record.publishToPublic},
        ${record.summary ? sql.json(record.summary as never) : null},
        ${record.errorMessage}, ${record.createdAt}, ${record.startedAt}, ${record.updatedAt}, ${record.finishedAt}
      )
    `;
    return record;
  }

  const db = ensureSqliteTable();
  db.prepare(`
    INSERT INTO deterministic_v2_runs (
      id, model_name, label, family, quantization, provider, provider_url,
      cot, suite_mode, max_tokens, status, total_cases, completed_cases,
      current_suite, current_case_id, publish_to_public, summary_json,
      error_message, created_at, started_at, updated_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    record.modelName,
    record.label,
    record.family,
    record.quantization,
    record.provider,
    record.providerUrl,
    record.cot,
    record.suiteMode,
    record.maxTokens,
    record.status,
    record.totalCases,
    record.completedCases,
    record.currentSuite,
    record.currentCaseId,
    record.publishToPublic ? 1 : 0,
    record.summary ? JSON.stringify(record.summary) : null,
    record.errorMessage,
    record.createdAt,
    record.startedAt,
    record.updatedAt,
    record.finishedAt,
  );
  return record;
}

export async function getDeterministicV2Run(id: string): Promise<DeterministicV2RunRecord | null> {
  const sql = await ensurePostgresTable();
  if (sql) {
    const rows = await sql<Array<Record<string, unknown>>>`
      SELECT * FROM deterministic_v2_runs WHERE id = ${id} LIMIT 1
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }
  const db = ensureSqliteTable();
  const row = db.prepare(`SELECT * FROM deterministic_v2_runs WHERE id = ? LIMIT 1`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapRow(row) : null;
}

export async function updateDeterministicV2Run(
  id: string,
  patch: Partial<
    Pick<
      DeterministicV2RunRecord,
      | "status"
      | "completedCases"
      | "currentSuite"
      | "currentCaseId"
      | "publishToPublic"
      | "summary"
      | "errorMessage"
      | "startedAt"
      | "updatedAt"
      | "finishedAt"
      | "label"
      | "family"
    >
  >,
): Promise<DeterministicV2RunRecord | null> {
  const existing = await getDeterministicV2Run(id);
  if (!existing) return null;

  const next: DeterministicV2RunRecord = {
    ...existing,
    ...patch,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };

  const sql = await ensurePostgresTable();
  if (sql) {
    await sql`
      UPDATE deterministic_v2_runs
      SET
        label = ${next.label},
        family = ${next.family},
        status = ${next.status},
        completed_cases = ${next.completedCases},
        current_suite = ${next.currentSuite},
        current_case_id = ${next.currentCaseId},
        publish_to_public = ${next.publishToPublic},
        summary_json = ${next.summary ? sql.json(next.summary as never) : null},
        error_message = ${next.errorMessage},
        started_at = ${next.startedAt},
        updated_at = ${next.updatedAt},
        finished_at = ${next.finishedAt}
      WHERE id = ${id}
    `;
    return next;
  }

  const db = ensureSqliteTable();
  db.prepare(`
    UPDATE deterministic_v2_runs
    SET
      label = ?,
      family = ?,
      status = ?,
      completed_cases = ?,
      current_suite = ?,
      current_case_id = ?,
      publish_to_public = ?,
      summary_json = ?,
      error_message = ?,
      started_at = ?,
      updated_at = ?,
      finished_at = ?
    WHERE id = ?
  `).run(
    next.label,
    next.family,
    next.status,
    next.completedCases,
    next.currentSuite,
    next.currentCaseId,
    next.publishToPublic ? 1 : 0,
    next.summary ? JSON.stringify(next.summary) : null,
    next.errorMessage,
    next.startedAt,
    next.updatedAt,
    next.finishedAt,
    id,
  );
  return next;
}

export async function listDeterministicV2Runs(limit = 50): Promise<DeterministicV2RunRecord[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  const sql = await ensurePostgresTable();
  if (sql) {
    const rows = await sql<Array<Record<string, unknown>>>`
      SELECT * FROM deterministic_v2_runs
      ORDER BY created_at DESC
      LIMIT ${safeLimit}
    `;
    return rows.map(mapRow);
  }
  const db = ensureSqliteTable();
  const rows = db
    .prepare(`SELECT * FROM deterministic_v2_runs ORDER BY created_at DESC LIMIT ?`)
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapRow);
}

export async function deleteDeterministicV2Run(id: string): Promise<boolean> {
  const sql = await ensurePostgresTable();
  if (sql) {
    const deleted = await sql`DELETE FROM deterministic_v2_runs WHERE id = ${id} RETURNING id`;
    return deleted.length > 0;
  }
  const db = ensureSqliteTable();
  const res = db.prepare(`DELETE FROM deterministic_v2_runs WHERE id = ?`).run(id);
  return res.changes > 0;
}

/**
 * Returns sanitized public entries + memory profiles for all COMPLETED & published
 * Deterministic v2 runs (ordered oldest-to-newest so newer runs naturally supersede older ones
 * for the same model_key + cot when merged). Never exposes providerUrl or secrets.
 */
export async function listPublishedDeterministicV2Payload(): Promise<{
  entries: PublicDeterministicEntry[];
  memory: PublicDeterministicMemoryRow[];
  completedCount: number;
}> {
  const sql = await ensurePostgresTable();
  let rows: DeterministicV2RunRecord[] = [];
  if (sql) {
    const rawRows = await sql<Array<Record<string, unknown>>>`
      SELECT * FROM deterministic_v2_runs
      WHERE status = 'COMPLETED' AND publish_to_public = TRUE
      ORDER BY finished_at ASC NULLS LAST, created_at ASC
    `;
    rows = rawRows.map(mapRow);
  } else {
    const db = ensureSqliteTable();
    const rawRows = db
      .prepare(`
        SELECT * FROM deterministic_v2_runs
        WHERE status = 'COMPLETED' AND publish_to_public = 1
        ORDER BY finished_at ASC, created_at ASC
      `)
      .all() as Array<Record<string, unknown>>;
    rows = rawRows.map(mapRow);
  }

  const entries: PublicDeterministicEntry[] = [];
  const memory: PublicDeterministicMemoryRow[] = [];
  for (const run of rows) {
    if (run.summary?.entry) entries.push(run.summary.entry);
    if (run.summary?.memory) memory.push(run.summary.memory);
  }
  return { entries, memory, completedCount: rows.length };
}
