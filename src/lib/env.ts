function readServerEnv(name: string) {
	const value = process.env[name];

	if (!value) {
		throw new Error(`Missing required environment variable: ${name}`);
	}

	return value;
}

/** KAPOW_REQUIRE_APPROVAL=true makes the host approve each song. Off by default. */
export function requiresApproval() {
	return ["1", "true", "yes", "on"].includes(
		(process.env.KAPOW_REQUIRE_APPROVAL ?? "").trim().toLowerCase(),
	);
}

export function getYouTubeApiKey() {
	return readServerEnv("YOUTUBE_API_KEY");
}
