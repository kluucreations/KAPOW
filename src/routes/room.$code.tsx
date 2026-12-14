import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Heart, Lock, MicVocal, SearchCode, UserRound, Users } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import {
	BackHomeButton,
	ComicWordmark,
	EmptyState,
	HeroFrame,
	NeonPanel,
	QueueCard,
	SearchField,
	SearchResults,
} from "#/components/kapow-ui";
import { getClientHeaders, useRoomLiveQuery } from "#/hooks/use-room-live-query";
import { queryKeys } from "#/lib/query";
import { getStoredGuestName, setStoredGuestName } from "#/lib/storage";
import type { SongSearchResult } from "#/lib/types";
import { addSongToQueue, searchYouTube, toggleVote } from "#/server/rooms";

export const Route = createFileRoute("/room/$code")({
	component: GuestRoomPage,
});

function GuestRoomPage() {
	const { code } = Route.useParams();
	const queryClient = useQueryClient();
	const roomQuery = useRoomLiveQuery(code);
	const roomQueryKey = queryKeys.room(code);
	const [guestName, setGuestName] = useState("");
	const [draftGuestName, setDraftGuestName] = useState("");
	const [search, setSearch] = useState("");
	const [results, setResults] = useState<SongSearchResult[]>([]);
	const [submissionNotice, setSubmissionNotice] = useState("");
	// A song the guest tapped before locking in a name; added once they do.
	const [pendingSong, setPendingSong] = useState<SongSearchResult | null>(null);
	const [nameNudge, setNameNudge] = useState(false);
	const namePanelRef = useRef<HTMLDivElement>(null);
	const nameInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const storedGuestName = getStoredGuestName();
		setGuestName(storedGuestName);
		setDraftGuestName(storedGuestName);
	}, []);

	useEffect(() => {
		if (!nameNudge) {
			return;
		}

		const timeout = window.setTimeout(() => setNameNudge(false), 1400);
		return () => window.clearTimeout(timeout);
	}, [nameNudge]);

	// Defined below, but only called after render, when it exists.
	const addPendingSongRef = useRef<(song: SongSearchResult) => void>(() => {});

	useEffect(() => {
		if (guestName.trim() && pendingSong) {
			addPendingSongRef.current(pendingSong);
			setPendingSong(null);
		}
	}, [guestName, pendingSong]);

	const searchMutation = useMutation({
		mutationFn: (value: string) => searchYouTube({ data: { query: value } }),
		onSuccess: (data) => {
			setResults(data);
		},
	});
	const addSongMutation = useMutation({
		mutationFn: (song: SongSearchResult) =>
			addSongToQueue({
				data: {
					code,
					songId: song.id,
					songTitle: song.title,
					artist: song.artist,
					thumbnailUrl: song.thumbnail,
					submitterName: guestName,
				},
				headers: getClientHeaders(),
			}),
		onMutate: async (song) => {
			await queryClient.cancelQueries({ queryKey: roomQueryKey });
			const previousSearch = search;
			const previousResults = results;

			setSubmissionNotice(
				roomQuery.data?.requiresApproval
					? `Sending "${song.title}" to the host for approval...`
					: `Adding "${song.title}" to the queue...`,
			);
			setResults([]);
			setSearch("");

			return {
				previousSearch,
				previousResults,
			};
		},
		onError: (_error, _song, context) => {
			setSubmissionNotice("");
			setSearch(context?.previousSearch ?? "");
			setResults(context?.previousResults ?? []);
		},
		onSuccess: (snapshot) => {
			setSubmissionNotice(
				snapshot.requiresApproval
					? "Song submitted. It’s waiting for host approval."
					: "Song added to the queue!",
			);
			queryClient.setQueryData(roomQueryKey, snapshot);
		},
		onSettled: () => {
			void queryClient.invalidateQueries({ queryKey: roomQueryKey });
		},
	});
	const voteMutation = useMutation({
		mutationFn: (queueId: string) =>
			toggleVote({
				data: {
					code,
					queueId,
					voterName: guestName,
				},
				headers: getClientHeaders(),
			}),
		onSuccess: (snapshot) => {
			queryClient.setQueryData(roomQueryKey, snapshot);
		},
	});

	addPendingSongRef.current = (song) => addSongMutation.mutate(song);

	function handleSearch() {
		const nextSearch = search.trim();

		if (!nextSearch) {
			setResults([]);
			return;
		}

		searchMutation.mutate(nextSearch);
	}

	function promptForName(song?: SongSearchResult) {
		if (song) {
			setPendingSong(song);
		}

		namePanelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
		nameInputRef.current?.focus({ preventScroll: true });
		setNameNudge(false);
		window.requestAnimationFrame(() => setNameNudge(true));
	}

	function handleAddSong(song: SongSearchResult) {
		if (!guestName.trim()) {
			promptForName(song);
			return;
		}

		addSongMutation.mutate(song);
	}

	function handleNameLock() {
		const nextName = draftGuestName.trim().slice(0, 32);

		if (!nextName) {
			return;
		}

		startTransition(() => {
			setGuestName(nextName);
			setStoredGuestName(nextName);
		});
	}

	if (roomQuery.isPending) {
		return (
			<main className="page-shell">
				<EmptyState
					title="Loading room..."
					body="Tuning the speakers and syncing the queue."
					icon={<MicVocal />}
				/>
			</main>
		);
	}

	if (roomQuery.isError || !roomQuery.data) {
		return (
			<main className="page-shell">
				<EmptyState
					title="Room not found"
					body="That code didn’t match an active Kapow room. Double-check the letters and try again."
					icon={<SearchCode />}
					action={<BackHomeButton />}
				/>
			</main>
		);
	}

	const snapshot = roomQuery.data;
	const needsName = !guestName.trim();

	if (snapshot.room.status === "closed") {
		return (
			<main className="page-shell">
				<EmptyState
					title="Room closed"
					body="The host has wrapped the room for now. Hang tight while they reopen or spin up a new one."
					icon={<Lock />}
					action={<BackHomeButton />}
				/>
			</main>
		);
	}

	return (
		<main className="page-shell guest-shell">
			<HeroFrame
				eyebrow="Guest Console"
				title={`Room ${snapshot.room.code}`}
				subtitle="Search for karaoke-ready tracks, submit your song, and hype up the queue with votes."
				aside={<ComicWordmark />}
			/>

			<div className="guest-layout mt-4 grid gap-4 lg:mt-6 lg:gap-6 lg:grid-cols-[1fr_1.2fr]">
				<div className="guest-side space-y-4 lg:space-y-6">
					<div
						ref={namePanelRef}
						className={[
							"name-panel",
							needsName ? "name-panel--required" : "",
							nameNudge ? "name-panel--nudge" : "",
						].join(" ")}
					>
						<NeonPanel className="p-5 sm:p-6">
							<p className="hero-eyebrow">Singer ID</p>
							<h2 className="section-title">
								{guestName ? "Signed in for this session" : "Enter your name"}
							</h2>
							{guestName ? (
								<div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-4">
									<p className="text-sm font-semibold tracking-[0.18em] uppercase text-white/60">
										Singer ID locked
									</p>
									<p className="mt-2 text-2xl font-semibold text-white">{guestName}</p>
									<p className="mt-2 text-sm text-white/70">
										This name now follows your submissions and votes for this session.
									</p>
								</div>
							) : (
								<>
									{pendingSong ? (
										<p className="name-panel__pending">
											Lock in your name to add <strong>“{pendingSong.title}”</strong>
										</p>
									) : null}
									<input
										ref={nameInputRef}
										value={draftGuestName}
										onChange={(event) => setDraftGuestName(event.target.value)}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												handleNameLock();
											}
										}}
										className="kapow-input mt-4"
										placeholder="Alex"
										maxLength={32}
									/>
									<button
										type="button"
										className="kapow-button kapow-button--accent mt-4"
										onClick={handleNameLock}
										disabled={!draftGuestName.trim()}
									>
										{pendingSong ? "Lock In & Add Song" : "Lock In Singer ID"}
									</button>
								</>
							)}
						</NeonPanel>
					</div>

					<NeonPanel className="p-5 sm:p-6">
						<p className="hero-eyebrow">Find A Song</p>
						<h2 className="section-title">Search the karaoke vault</h2>
						<div className="mt-4">
							<SearchField value={search} onChange={setSearch} onSubmit={handleSearch} />
						</div>
						{needsName ? (
							<div className="name-required-callout mt-4" role="alert">
								<UserRound size={22} />
								<div>
									<p className="name-required-callout__title">Lock in your singer name first</p>
									<p>The room needs to know who to call up. You can search now and pick after.</p>
								</div>
								<button
									type="button"
									className="name-required-callout__button"
									onClick={() => promptForName()}
								>
									Add my name
								</button>
							</div>
						) : null}
						<div className="mt-5">
							<SearchResults
								results={results}
								isLoading={searchMutation.isPending}
								disabled={addSongMutation.isPending}
								onAdd={handleAddSong}
							/>
							{search.trim() && !searchMutation.isPending && results.length === 0 ? (
								<p className="mt-4 text-sm text-white/70">
									No embeddable karaoke videos found for that search. Try a more specific song title
									or artist.
								</p>
							) : null}
							{submissionNotice ? (
								<p className="mt-4 text-sm text-[#ffd84d]">{submissionNotice}</p>
							) : null}
						</div>
					</NeonPanel>
				</div>

				<NeonPanel className="guest-queue p-5 sm:p-6">
					<div className="mb-5 flex items-center justify-between">
						<div>
							<p className="hero-eyebrow">Current Queue</p>
							<h2 className="section-title">Crowd-powered lineup</h2>
						</div>
						<span className="vote-pill">
							<Users size={16} />
							{snapshot.queue.length}
						</span>
					</div>

					<div className="guest-queue__list space-y-4">
						{snapshot.queue.map((item) => (
							<QueueCard
								key={item.id}
								item={item}
								emphasis={item.status === "playing" ? "On Deck" : undefined}
								action={
									item.status === "waiting" ? (
										<button
											type="button"
											className="kapow-button kapow-button--accent"
											onClick={() => voteMutation.mutate(item.id)}
											disabled={voteMutation.isPending}
										>
											<Heart size={16} />
											{item.hasVoted ? "Unvote" : "Hype This"}
										</button>
									) : null
								}
							/>
						))}
					</div>
				</NeonPanel>
			</div>
		</main>
	);
}
