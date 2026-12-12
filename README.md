# KAPOW

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-ElianCodes-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/ElianCodes)
[![Discord](https://img.shields.io/discord/1495441903297237043?label=Discord&logo=discord&logoColor=white&color=5865F2)](https://discord.gg/M3wzFpGbzp)
[![Discord](https://img.shields.io/discord/1495441903297237043?label=Discord&logo=discord&logoColor=white&color=5865F2)](https://discord.gg/M3wzFpGbzp)?label=Discord&logo=discord&logoColor=white&color=5865F2)](https://discord.gg/M3wzFpGbzp)

Comic-book karaoke queue manager. Hosts spin up a room, guests scan a QR code and search for tracks, the crowd votes songs up the queue, and the host runs the night from a dedicated control booth.

## Stack

- **[TanStack Start](https://tanstack.com/start)** — React SSR framework with file-based routing
- **[TanStack Router](https://tanstack.com/router) + [TanStack Query](https://tanstack.com/query)** — type-safe routing and server-state management
- **SQLite** (Node's built-in `node:sqlite`) — rooms, queue, votes and search cache in a single file
- **Server-Sent Events** — Kapow's server pushes live queue/vote updates to every browser in a room
- **[Tailwind CSS v4](https://tailwindcss.com)** — styling
- **[dnd-kit](https://dndkit.com)** — drag-and-drop queue reordering (host view)
- **YouTube Data API v3** — song search

## How it works

1. Host creates a room → gets a host token, a 6-character join code, and a QR code
2. Guests join via the code or QR → search YouTube for karaoke tracks → add to queue with their name
3. Everyone votes; highest-voted pending song rises to the top
4. Host manages playback from `/host/:code`, drives the TV display at `/display/:code`

## Environment

Create a `.env` file at the project root:

```bash
YOUTUBE_API_KEY=
# Optional: where the SQLite file lives (default /data/kapow.db)
KAPOW_DB_PATH=
# Optional: text added after every YouTube search. Unset or empty = search exactly what guests type.
KAPOW_SEARCH_SUFFIX=
# Optional: true = the host must approve each song before it joins the queue. Default false.
KAPOW_REQUIRE_APPROVAL=
# Optional: hide search results longer than this many minutes (default 10, 0 = no limit)
KAPOW_MAX_SONG_MINUTES=
```

`KAPOW_SEARCH_SUFFIX` is appended directly to the guest's search, so start it with a space:

| Value | Guest types | Sent to YouTube |
|---|---|---|
| *(unset or empty)* | `Bohemian Rhapsody` | `Bohemian Rhapsody` |
| `" lyrics"` | `Bohemian Rhapsody` | `Bohemian Rhapsody lyrics` |
| `" karaoke"` | `Bohemian Rhapsody` | `Bohemian Rhapsody karaoke` (upstream KAPOW behaviour) |

With `KAPOW_REQUIRE_APPROVAL` off, guests' songs go straight into the queue. Set it to `true` to
get upstream KAPOW's behaviour, where songs wait in the host's "Pending Approval" list.

`KAPOW_MAX_SONG_MINUTES` keeps compilations, "10 hours of…" loops and full albums out of search
results by dropping any video longer than the limit. Live streams are always left out. Song length
is shown next to each result.

## Development

```bash
npm install
npm run dev        # starts on http://localhost:3000
```

## Database

Everything is stored in one SQLite file (`KAPOW_DB_PATH`, default `/data/kapow.db`). Kapow creates
its tables on startup, so there are no migrations to run. In Docker, keep `/data` on a volume so
rooms survive container updates.

Live updates come from Kapow itself: every change to a room is pushed to the browsers watching it
over `/api/rooms/:code/events`. Run a single Kapow instance per database file.

## Build

```bash
npm run build
npm run preview
```

## Docker

This fork publishes `ghcr.io/kluucreations/kapow` from GitHub Actions on every push:

```bash
docker run -p 3000:3000 \
  -v kapow-data:/data \
  -e YOUTUBE_API_KEY=your-key \
  -e KAPOW_SEARCH_SUFFIX=" lyrics" \
  ghcr.io/kluucreations/kapow:latest
```

Or build it yourself:

```bash
docker build -t kapow .
```

## Code quality

```bash
npm run lint       # Biome lint
npm run format     # Biome format
npm run check      # Biome lint + format together
npm test           # Vitest
```

## Routes

| Route | Description |
|---|---|
| `/` | Landing — create or join a room |
| `/room/:code` | Guest view — search songs, add to queue, vote |
| `/host/:code?token=` | Host control booth — manage queue, advance songs |
| `/display/:code` | TV display — now playing, full-screen comic mode |
