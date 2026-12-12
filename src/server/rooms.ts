import { createServerFn } from "@tanstack/react-start";
import { getYouTubeApiKey, requiresApproval } from "#/lib/env";
import { getDb, newId, now, transaction } from "#/lib/server/db";
import { generateRoomCode } from "#/lib/server/room-code";
import { notifyRoom } from "#/lib/server/room-events";
import { getFingerprint } from "#/lib/server/security";
import type {
	CreateRoomResult,
	QueueItem,
	QueueRow,
	RoomRow,
	RoomSnapshot,
	SessionStat,
	SongSearchResult,
	VoteRow,
} from "#/lib/types";
import { sortQueue } from "#/lib/utils";

function requireString(value: unknown, label: string) {
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(`Invalid ${label}`);
	}

	return value.trim();
}

function normalizeCode(code: string) {
	return code.trim().toUpperCase();
}

function voteMap(votes: VoteRow[]) {
	return votes.reduce<Record<string, number>>((acc, vote) => {
		acc[vote.queue_id] = (acc[vote.queue_id] ?? 0) + 1;
		return acc;
	}, {});
}

function fingerprintAlias(fingerprint: string) {
	return `Guest ${fingerprint.slice(0, 4).toUpperCase()}`;
}

function buildSessionStats(queue: QueueItem[], votes: VoteRow[]): SessionStat[] {
	const singerCounts = queue.reduce<Record<string, number>>((acc, item) => {
		acc[item.submitter_name] = (acc[item.submitter_name] ?? 0) + 1;
		return acc;
	}, {});
	const topSingerEntry = Object.entries(singerCounts).sort((left, right) => {
		if (right[1] !== left[1]) {
			return right[1] - left[1];
		}

		return left[0].localeCompare(right[0]);
	})[0];

	const topVotedSong = [...queue].sort((left, right) => {
		if (right.votes !== left.votes) {
			return right.votes - left.votes;
		}

		return left.position - right.position;
	})[0];

	const voterCounts = votes.reduce<Record<string, number>>((acc, vote) => {
		acc[vote.fingerprint] = (acc[vote.fingerprint] ?? 0) + 1;
		return acc;
	}, {});
	const voterNames = votes.reduce<Record<string, string>>((acc, vote) => {
		if (vote.voter_name?.trim()) {
			acc[vote.fingerprint] = vote.voter_name.trim();
		}

		return acc;
	}, {});
	const topVoterEntry = Object.entries(voterCounts).sort((left, right) => {
		if (right[1] !== left[1]) {
			return right[1] - left[1];
		}

		return left[0].localeCompare(right[0]);
	})[0];

	return [
		{
			label: "Top Singer",
			value: topSingerEntry
				? `${topSingerEntry[0]} • ${topSingerEntry[1]} song${topSingerEntry[1] === 1 ? "" : "s"}`
				: "Nobody queued yet",
			accent: "#ffd84d",
		},
		{
			label: "Top Hype Giver",
			value: topVoterEntry
				? `${voterNames[topVoterEntry[0]] ?? fingerprintAlias(topVoterEntry[0])} • ${topVoterEntry[1]} vote${topVoterEntry[1] === 1 ? "" : "s"}`
				: "No votes yet",
			accent: "#4fd5ff",
		},
		{
			label: "Crowd Favorite",
			value: topVotedSong
				? `${topVotedSong.song_title} • ${topVotedSong.votes} hype`
				: "Waiting on the first anthem",
			accent: "#f94892",
		},
		{
			label: "Session Hype",
			value: `${votes.length} total vote${votes.length === 1 ? "" : "s"}`,
			accent: "#ff8d3a",
		},
	];
}

function getRoomForCode(code: string) {
	const room = getDb()
		.prepare("select id, code, status, host_token, created_at from rooms where code = ?")
		.get(normalizeCode(code)) as RoomRow | undefined;

	if (!room) {
		throw new Error("Room not found");
	}

	return room;
}

function loadSnapshot(code: string, hostToken?: string): RoomSnapshot {
	const db = getDb();
	const room = getRoomForCode(code);
	const fingerprint = getFingerprint();
	const queueRows = db
		.prepare(
			"select id, room_id, song_id, song_title, artist, thumbnail_url, submitter_name, status, position, created_at from queue where room_id = ?",
		)
		.all(room.id) as unknown as QueueRow[];
	const votes = db
		.prepare(
			"select v.id, v.queue_id, v.fingerprint, v.voter_name from votes v join queue q on q.id = v.queue_id where q.room_id = ?",
		)
		.all(room.id) as unknown as VoteRow[];
	const ownVotes = votes.filter((vote) => vote.fingerprint === fingerprint);

	const counts = voteMap(votes);
	const ownVoteIds = new Set(ownVotes.map((vote) => vote.queue_id));
	const allQueue = sortQueue(
		queueRows.map((row) => ({
			...row,
			votes: counts[row.id] ?? 0,
			hasVoted: ownVoteIds.has(row.id),
		})),
	) as QueueItem[];
	const pendingQueue = allQueue.filter((item) => item.status === "pending");
	const approvedQueue = allQueue.filter((item) => item.status !== "pending");
	const visibleQueue = hostToken === room.host_token ? allQueue : approvedQueue;
	const nowPlaying = approvedQueue.find((item) => item.status === "playing") ?? null;
	const nextUp =
		approvedQueue.find(
			(item) => item.status === "waiting" && (!nowPlaying || item.position > nowPlaying.position),
		) ??
		approvedQueue.find((item) => item.status === "waiting") ??
		null;

	return {
		room: {
			id: room.id,
			code: room.code,
			status: room.status,
			created_at: room.created_at,
		},
		queue: visibleQueue,
		pendingQueue: hostToken === room.host_token ? pendingQueue : [],
		nowPlaying,
		nextUp,
		stats: buildSessionStats(approvedQueue, votes),
		viewerFingerprint: fingerprint,
		isHost: hostToken === room.host_token,
		requiresApproval: requiresApproval(),
	};
}

function ensureHostRoom(code: string, hostToken: string) {
	const room = getRoomForCode(code);

	if (room.host_token !== hostToken) {
		throw new Error("Invalid host token");
	}

	return room;
}

function getNextWaitingSong(queue: QueueItem[]) {
	return (
		queue
			.filter((item) => item.status === "waiting")
			.sort((left, right) => left.position - right.position)[0] ?? null
	);
}

const CACHE_TTL_HOURS = 1;
const RESULTS_SHOWN = 8;
// Ask YouTube for more than we show, so there are still enough after
// compilations and other overly long videos are filtered out. A search costs
// the same quota whatever maxResults is.
const RESULTS_FETCHED = 20;

/** KAPOW_MAX_SONG_MINUTES: longest video shown in search (default 10, 0 = no limit). */
function getMaxSongSeconds() {
	const raw = process.env.KAPOW_MAX_SONG_MINUTES?.trim();
	const minutes = raw ? Number(raw) : 10;

	return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : Number.POSITIVE_INFINITY;
}

/** Converts YouTube's ISO 8601 durations (e.g. "PT3M45S", "PT10H", "P1DT2H") to seconds. */
function parseIsoDuration(value: string | undefined) {
	const match = value?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);

	if (!match) {
		return undefined;
	}

	const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
	return Number(days) * 86_400 + Number(hours) * 3_600 + Number(minutes) * 60 + Number(seconds);
}

function filterByLength(results: SongSearchResult[]) {
	const maxSeconds = getMaxSongSeconds();

	return results
		.filter((song) => song.durationSeconds === undefined || song.durationSeconds <= maxSeconds)
		.slice(0, RESULTS_SHOWN);
}

async function fetchYouTubeResults(query: string): Promise<SongSearchResult[]> {
	const searchParams = new URLSearchParams({
		key: getYouTubeApiKey(),
		part: "snippet",
		maxResults: String(RESULTS_FETCHED),
		q: `${query}${process.env.KAPOW_SEARCH_SUFFIX ?? ""}`,
		type: "video",
	});

	const response = await fetch(
		`https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
	);

	if (!response.ok) {
		throw new Error("YouTube search failed");
	}

	const json = (await response.json()) as {
		items?: Array<{
			id?: { videoId?: string };
			snippet?: {
				title?: string;
				channelTitle?: string;
				thumbnails?: {
					high?: { url?: string };
					medium?: { url?: string };
					default?: { url?: string };
				};
			};
		}>;
	};
	const searchItems = (json.items ?? [])
		.map((item) => {
			const id = item.id?.videoId;
			const title = item.snippet?.title;

			if (!id || !title) {
				return null;
			}

			return {
				id,
				title,
				artist: item.snippet?.channelTitle ?? "Unknown Artist",
				thumbnail:
					item.snippet?.thumbnails?.high?.url ??
					item.snippet?.thumbnails?.medium?.url ??
					item.snippet?.thumbnails?.default?.url ??
					"",
			};
		})
		.filter((item): item is SongSearchResult => Boolean(item));

	if (searchItems.length === 0) {
		return [];
	}

	const detailsParams = new URLSearchParams({
		key: getYouTubeApiKey(),
		part: "status,contentDetails",
		id: searchItems.map((item) => item.id).join(","),
	});
	const detailsResponse = await fetch(
		`https://www.googleapis.com/youtube/v3/videos?${detailsParams.toString()}`,
	);

	if (!detailsResponse.ok) {
		throw new Error("YouTube video details lookup failed");
	}

	const detailsJson = (await detailsResponse.json()) as {
		items?: Array<{
			id?: string;
			status?: { embeddable?: boolean };
			contentDetails?: { duration?: string };
		}>;
	};
	const details = new Map(
		(detailsJson.items ?? []).map((item) => [
			item.id ?? "",
			{
				embeddable: item.status?.embeddable,
				durationSeconds: parseIsoDuration(item.contentDetails?.duration),
			},
		]),
	);

	return (
		searchItems
			.map((item) => ({
				...item,
				embeddable: details.get(item.id)?.embeddable !== false,
				durationSeconds: details.get(item.id)?.durationSeconds,
			}))
			.filter((item) => item.embeddable !== false)
			// Live streams and upcoming premieres report a length of 0.
			.filter((item) => item.durationSeconds !== 0)
	);
}

export const searchYouTube = createServerFn({ method: "GET" })
	.inputValidator((input: { query: string }) => ({
		query: requireString(input.query, "query"),
	}))
	.handler(async ({ data }): Promise<SongSearchResult[]> => {
		const db = getDb();
		const cacheKey = data.query.toLowerCase();
		const cached = db
			.prepare("select results, created_at from search_cache where query = ?")
			.get(cacheKey) as { results: string; created_at: string } | undefined;

		if (cached) {
			const ageHours = (Date.now() - new Date(cached.created_at).getTime()) / 3_600_000;

			if (ageHours < CACHE_TTL_HOURS) {
				return filterByLength(JSON.parse(cached.results) as SongSearchResult[]);
			}
		}

		const results = await fetchYouTubeResults(data.query);

		db.prepare(
			"insert into search_cache (query, results, created_at) values (?, ?, ?) on conflict(query) do update set results = excluded.results, created_at = excluded.created_at",
		).run(cacheKey, JSON.stringify(results), now());

		return filterByLength(results);
	});

export const createRoom = createServerFn({ method: "POST" }).handler(
	async (): Promise<CreateRoomResult> => {
		const insert = getDb().prepare(
			"insert into rooms (id, code, host_token, status, created_at) values (?, ?, ?, 'open', ?)",
		);
		let lastErrorMessage = "Unable to create room";

		for (let attempt = 0; attempt < 10; attempt += 1) {
			const code = generateRoomCode();
			const hostToken = crypto.randomUUID();

			try {
				insert.run(newId(), code, hostToken, now());
				return { code, hostToken };
			} catch (error) {
				// Most likely a room code collision: try another code.
				lastErrorMessage = error instanceof Error ? error.message : lastErrorMessage;
			}
		}

		throw new Error(lastErrorMessage);
	},
);

export const getRoomSnapshot = createServerFn({ method: "GET" })
	.inputValidator((input: { code: string; hostToken?: string }) => ({
		code: requireString(input.code, "room code"),
		hostToken: typeof input.hostToken === "string" ? input.hostToken : undefined,
	}))
	.handler(async ({ data }) => loadSnapshot(data.code, data.hostToken));

export const addSongToQueue = createServerFn({ method: "POST" })
	.inputValidator(
		(input: {
			code: string;
			songId: string;
			songTitle: string;
			artist: string;
			thumbnailUrl: string;
			submitterName: string;
		}) => ({
			code: requireString(input.code, "room code"),
			songId: requireString(input.songId, "song id"),
			songTitle: requireString(input.songTitle, "song title"),
			artist: requireString(input.artist, "artist"),
			thumbnailUrl: requireString(input.thumbnailUrl, "thumbnail"),
			submitterName: requireString(input.submitterName, "submitter name").slice(0, 32),
		}),
	)
	.handler(async ({ data }) => {
		const db = getDb();
		const room = getRoomForCode(data.code);

		if (room.status !== "open") {
			throw new Error("Room is closed");
		}

		transaction(() => {
			const { max } = db
				.prepare("select coalesce(max(position), 0) as max from queue where room_id = ?")
				.get(room.id) as { max: number };

			db.prepare(
				"insert into queue (id, room_id, song_id, song_title, artist, thumbnail_url, submitter_name, status, position, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			).run(
				newId(),
				room.id,
				data.songId,
				data.songTitle,
				data.artist,
				data.thumbnailUrl,
				data.submitterName,
				// Without host approval, songs go straight into the queue.
				requiresApproval() ? "pending" : "waiting",
				max + 1,
				now(),
			);
		});

		notifyRoom(room.code);
		return loadSnapshot(data.code);
	});

export const toggleVote = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; queueId: string; voterName?: string }) => ({
		code: requireString(input.code, "room code"),
		queueId: requireString(input.queueId, "queue id"),
		voterName: typeof input.voterName === "string" ? input.voterName.trim().slice(0, 32) : "",
	}))
	.handler(async ({ data }) => {
		const db = getDb();
		const room = getRoomForCode(data.code);
		const fingerprint = getFingerprint();

		transaction(() => {
			const item = db
				.prepare("select id from queue where id = ? and room_id = ?")
				.get(data.queueId, room.id);

			if (!item) {
				throw new Error("Song not found in this room");
			}

			const existingVote = db
				.prepare("select id from votes where queue_id = ? and fingerprint = ?")
				.get(data.queueId, fingerprint) as { id: string } | undefined;

			if (existingVote) {
				db.prepare("delete from votes where id = ?").run(existingVote.id);
			} else {
				db.prepare(
					"insert into votes (id, queue_id, fingerprint, voter_name, created_at) values (?, ?, ?, ?, ?)",
				).run(newId(), data.queueId, fingerprint, data.voterName || null, now());
			}
		});

		notifyRoom(room.code);
		return loadSnapshot(data.code);
	});

export const setRoomStatus = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; hostToken: string; status: "open" | "closed" }) => ({
		code: requireString(input.code, "room code"),
		hostToken: requireString(input.hostToken, "host token"),
		status: input.status === "closed" ? ("closed" as const) : ("open" as const),
	}))
	.handler(async ({ data }) => {
		const room = ensureHostRoom(data.code, data.hostToken);
		getDb().prepare("update rooms set status = ? where id = ?").run(data.status, room.id);

		notifyRoom(room.code);
		return loadSnapshot(data.code, data.hostToken);
	});

export const setQueueStatus = createServerFn({ method: "POST" })
	.inputValidator(
		(input: { code: string; hostToken: string; queueId: string; status: "playing" | "done" }) => ({
			code: requireString(input.code, "room code"),
			hostToken: requireString(input.hostToken, "host token"),
			queueId: requireString(input.queueId, "queue id"),
			status: input.status === "done" ? ("done" as const) : ("playing" as const),
		}),
	)
	.handler(async ({ data }) => {
		const db = getDb();
		const room = ensureHostRoom(data.code, data.hostToken);

		transaction(() => {
			if (data.status === "playing") {
				db.prepare(
					"update queue set status = 'waiting' where room_id = ? and status = 'playing'",
				).run(room.id);
			}

			db.prepare("update queue set status = ? where id = ? and room_id = ?").run(
				data.status,
				data.queueId,
				room.id,
			);
		});

		notifyRoom(room.code);
		return loadSnapshot(data.code, data.hostToken);
	});

export const removeQueueItem = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; hostToken: string; queueId: string }) => ({
		code: requireString(input.code, "room code"),
		hostToken: requireString(input.hostToken, "host token"),
		queueId: requireString(input.queueId, "queue id"),
	}))
	.handler(async ({ data }) => {
		const room = ensureHostRoom(data.code, data.hostToken);
		// Votes go with it (on delete cascade).
		getDb().prepare("delete from queue where id = ? and room_id = ?").run(data.queueId, room.id);

		notifyRoom(room.code);
		return loadSnapshot(data.code, data.hostToken);
	});

export const reorderQueue = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; hostToken: string; orderedQueueIds: string[] }) => ({
		code: requireString(input.code, "room code"),
		hostToken: requireString(input.hostToken, "host token"),
		orderedQueueIds: (Array.isArray(input.orderedQueueIds) ? input.orderedQueueIds : []).filter(
			(value): value is string => typeof value === "string",
		),
	}))
	.handler(async ({ data }) => {
		const db = getDb();
		const room = ensureHostRoom(data.code, data.hostToken);

		transaction(() => {
			const rows = db
				.prepare("select id, status from queue where room_id = ?")
				.all(room.id) as Array<{ id: string; status: string }>;
			const reorderableIds = new Set(
				rows
					.filter((item) => item.status === "playing" || item.status === "waiting")
					.map((item) => item.id),
			);
			const update = db.prepare("update queue set position = ? where id = ? and room_id = ?");

			data.orderedQueueIds
				.filter((id) => reorderableIds.has(id))
				.forEach((id, index) => {
					update.run(index + 1, id, room.id);
				});
		});

		notifyRoom(room.code);
		return loadSnapshot(data.code, data.hostToken);
	});

export const approveQueueItem = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; hostToken: string; queueId: string }) => ({
		code: requireString(input.code, "room code"),
		hostToken: requireString(input.hostToken, "host token"),
		queueId: requireString(input.queueId, "queue id"),
	}))
	.handler(async ({ data }) => {
		const room = ensureHostRoom(data.code, data.hostToken);
		getDb()
			.prepare(
				"update queue set status = 'waiting' where id = ? and room_id = ? and status = 'pending'",
			)
			.run(data.queueId, room.id);

		notifyRoom(room.code);
		return loadSnapshot(data.code, data.hostToken);
	});

export const advanceQueue = createServerFn({ method: "POST" })
	.inputValidator((input: { code: string; finishedQueueId?: string }) => ({
		code: requireString(input.code, "room code"),
		finishedQueueId: typeof input.finishedQueueId === "string" ? input.finishedQueueId : undefined,
	}))
	.handler(async ({ data }) => {
		const db = getDb();
		const room = getRoomForCode(data.code);
		const snapshot = loadSnapshot(data.code);
		const currentPlaying = snapshot.nowPlaying;
		const nextWaiting = getNextWaitingSong(snapshot.queue);

		if (data.finishedQueueId && currentPlaying?.id !== data.finishedQueueId) {
			return snapshot;
		}

		const nextToPlay =
			data.finishedQueueId && nextWaiting?.id === data.finishedQueueId
				? (snapshot.queue.find(
						(item) => item.status === "waiting" && item.id !== data.finishedQueueId,
					) ?? null)
				: nextWaiting;
		const setStatus = db.prepare("update queue set status = ? where id = ? and room_id = ?");

		transaction(() => {
			if (data.finishedQueueId) {
				setStatus.run("done", data.finishedQueueId, room.id);
			}

			if ((!currentPlaying || data.finishedQueueId) && nextToPlay) {
				setStatus.run("playing", nextToPlay.id, room.id);
			}
		});

		notifyRoom(room.code);
		return loadSnapshot(data.code);
	});
