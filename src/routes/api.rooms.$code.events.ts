import { createFileRoute } from "@tanstack/react-router";
import { subscribeToRoom } from "#/lib/server/room-events";

// Server-Sent Events stream: browsers in a room keep this open and get a
// "change" event whenever the room's queue, votes or status change.
export const Route = createFileRoute("/api/rooms/$code/events")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const encoder = new TextEncoder();
				let cleanup = () => {};

				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						const send = (chunk: string) => {
							try {
								controller.enqueue(encoder.encode(chunk));
							} catch {
								cleanup();
							}
						};

						send("retry: 3000\n\nevent: ready\ndata: {}\n\n");

						const unsubscribe = subscribeToRoom(params.code, () => {
							send("event: change\ndata: {}\n\n");
						});
						// Comments keep proxies from closing an idle connection.
						const keepAlive = setInterval(() => send(": ping\n\n"), 25_000);

						cleanup = () => {
							clearInterval(keepAlive);
							unsubscribe();
							try {
								controller.close();
							} catch {
								// already closed
							}
						};

						request.signal.addEventListener("abort", () => cleanup());
					},
					cancel() {
						cleanup();
					},
				});

				return new Response(stream, {
					headers: {
						"Content-Type": "text/event-stream",
						"Cache-Control": "no-cache, no-transform",
						Connection: "keep-alive",
						"X-Accel-Buffering": "no",
					},
				});
			},
		},
	},
});
