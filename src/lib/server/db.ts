import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
create table if not exists rooms (
  id text primary key,
  code text not null unique,
  host_token text not null unique,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at text not null
);

create table if not exists queue (
  id text primary key,
  room_id text not null references rooms(id) on delete cascade,
  song_id text not null,
  song_title text not null,
  artist text not null,
  thumbnail_url text not null,
  submitter_name text not null,
  status text not null default 'pending' check (status in ('pending', 'waiting', 'playing', 'done')),
  position integer not null,
  created_at text not null
);
create index if not exists queue_room_id_idx on queue(room_id);

create table if not exists votes (
  id text primary key,
  queue_id text not null references queue(id) on delete cascade,
  fingerprint text not null,
  voter_name text,
  created_at text not null,
  unique (queue_id, fingerprint)
);
create index if not exists votes_queue_id_idx on votes(queue_id);

create table if not exists search_cache (
  query text primary key,
  results text not null,
  created_at text not null
);
`;

const globalForDb = globalThis as typeof globalThis & { __kapowDb?: DatabaseSync };

/** Path of the SQLite file. Defaults to /data/kapow.db (the image's volume). */
export function getDatabasePath() {
	return process.env.KAPOW_DB_PATH || "/data/kapow.db";
}

export function getDb() {
	if (globalForDb.__kapowDb) {
		return globalForDb.__kapowDb;
	}

	const path = getDatabasePath();

	if (path !== ":memory:") {
		mkdirSync(dirname(path), { recursive: true });
	}

	const db = new DatabaseSync(path);
	db.exec("pragma journal_mode = wal;");
	db.exec("pragma foreign_keys = on;");
	db.exec("pragma busy_timeout = 5000;");
	db.exec(SCHEMA);

	globalForDb.__kapowDb = db;
	return db;
}

/** Runs fn inside a transaction; rolls back if it throws. */
export function transaction<T>(fn: () => T): T {
	const db = getDb();
	db.exec("begin");

	try {
		const result = fn();
		db.exec("commit");
		return result;
	} catch (error) {
		db.exec("rollback");
		throw error;
	}
}

export function newId() {
	return crypto.randomUUID();
}

export function now() {
	return new Date().toISOString();
}
