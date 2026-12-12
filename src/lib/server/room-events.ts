// In-process pub/sub that replaces Supabase Realtime: whenever a room's data
// changes, everyone watching that room (via the SSE route) is told to refetch.

type Listener = () => void;

const globalForEvents = globalThis as typeof globalThis & {
	__kapowRoomListeners?: Map<string, Set<Listener>>;
};

if (!globalForEvents.__kapowRoomListeners) {
	globalForEvents.__kapowRoomListeners = new Map();
}

const listeners = globalForEvents.__kapowRoomListeners;

function key(code: string) {
	return code.trim().toUpperCase();
}

export function subscribeToRoom(code: string, listener: Listener) {
	const roomKey = key(code);
	let set = listeners.get(roomKey);

	if (!set) {
		set = new Set();
		listeners.set(roomKey, set);
	}

	set.add(listener);

	return () => {
		set.delete(listener);

		if (set.size === 0) {
			listeners.delete(roomKey);
		}
	};
}

export function notifyRoom(code: string) {
	for (const listener of listeners.get(key(code)) ?? []) {
		try {
			listener();
		} catch {
			// A broken connection must not stop the others from hearing about it.
		}
	}
}
