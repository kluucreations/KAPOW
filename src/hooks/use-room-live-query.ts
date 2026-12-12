import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys } from "#/lib/query";
import { getSessionId } from "#/lib/storage";
import { getRoomSnapshot } from "#/server/rooms";

export function getClientHeaders() {
	return {
		"x-kapow-session": getSessionId(),
	};
}

export function useRoomLiveQuery(code: string, hostToken?: string) {
	const queryClient = useQueryClient();
	const query = useQuery({
		queryKey: queryKeys.room(code, hostToken),
		queryFn: () =>
			getRoomSnapshot({
				data: {
					code,
					hostToken,
				},
				headers: getClientHeaders(),
			}),
		refetchOnWindowFocus: false,
	});

	const roomId = query.data?.room.id;

	useEffect(() => {
		if (!roomId || typeof EventSource === "undefined") {
			return;
		}

		const invalidate = () =>
			queryClient.invalidateQueries({
				queryKey: queryKeys.room(code, hostToken),
			});
		// Kapow's own server pushes a "change" event whenever this room changes.
		const source = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events`);
		let connectedBefore = false;

		source.addEventListener("change", invalidate);
		source.addEventListener("ready", () => {
			// After a reconnect, catch up on anything missed while offline.
			if (connectedBefore) {
				void invalidate();
			}
			connectedBefore = true;
		});

		return () => {
			source.close();
		};
	}, [code, hostToken, roomId, queryClient]);

	return query;
}
