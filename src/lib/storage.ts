export const GUEST_NAME_KEY = "kapow.guest-name";
export const SESSION_ID_KEY = "kapow.session-id";

export function getStoredGuestName() {
	if (typeof window === "undefined") {
		return "";
	}

	return window.localStorage.getItem(GUEST_NAME_KEY) ?? "";
}

export function setStoredGuestName(name: string) {
	if (typeof window === "undefined") {
		return;
	}

	window.localStorage.setItem(GUEST_NAME_KEY, name);
}

export function hasStoredGuestName() {
	return Boolean(getStoredGuestName().trim());
}

export function getSessionId() {
	if (typeof window === "undefined") {
		return "";
	}

	const existing = window.localStorage.getItem(SESSION_ID_KEY);

	if (existing) {
		return existing;
	}

	const next = createSessionId();
	window.localStorage.setItem(SESSION_ID_KEY, next);
	return next;
}

// crypto.randomUUID only exists on HTTPS pages and localhost. Kapow is usually
// opened over plain http://<lan-ip>, so fall back to getRandomValues, which
// browsers provide everywhere.
function createSessionId() {
	if (typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}

	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
