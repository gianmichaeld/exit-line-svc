# exit-line-svc

Online rankings for [Exit Line](https://github.com/gianmichaeld/exit-line): a small
[Cloudflare Worker](https://developers.cloudflare.com/workers/) that keeps a top-50 list per level
as plain JSON files in [R2](https://developers.cloudflare.com/r2/). No database.

## How it works

| Address | What |
|---|---|
| `https://scores.exit-line.net/v{gen}/{level}.json` | A level's top 50: a static, public, read-only file (cached about a minute) |
| `POST https://api.exit-line.net/v1/players` | Register an anonymous player: returns `{ id, token }` |
| `POST https://api.exit-line.net/v1/scores` | Post a score: returns `{ rank, improved }` (`rank` is `null` outside the top 50) |

`gen` is the version of the game's level generator. When the generator changes, the same level
number becomes a different puzzle, so each generator version has its own leaderboards.

### Posting a score

```json
{ "id": "…", "token": "…", "gen": 1, "level": 7, "score": 1840, "app": "0.4.1", "name": "ABC", "replay": {} }
```

The Worker checks the token, merges the score into `v{gen}/{level}.json` and writes the file back
only if nobody else changed it in the meantime (an R2 conditional write); otherwise it re-reads and
tries again. A player appears at most once per level, with their best score. Equal scores rank the
earlier one higher. `name` is optional arcade-style initials (exactly 3 letters A-Z); without it the
entry shows `anon-` and the start of the ID. Posting new initials updates them in that level's list
even if the score isn't better.

### A level file

```json
{ "gen": 1, "level": 7, "updated": "2026-11-28T18:00:00.000Z",
  "top": [ { "id": "3fbd…", "name": "ABC", "score": 1840, "app": "0.4.1",
             "at": "2026-11-28T17:55:12.000Z" } ] }
```

## Pre-release: scores are not verified

During the pre-release, scores are accepted as sent; the server does not replay games. Guards:
a signed token per player (so nobody can post as someone else), a score ceiling, sane `gen` and
`level` ranges, a rate limit, and a size limit. Replays sent with a score are kept privately so
leaders can be checked once verification exists.

## What is collected

- **Player ID**: random, made by the server; not linked to your device, account or name. Public in
  the level files.
- **Initials**: the 3 letters you choose in the game, if any. Public in the level files.
- **Per score**: generator version, level, score, game version, time, and an optional replay (the
  order and timing of your taps). Everything except the replay is public in the level files; the
  replay is private and only kept while you're in that level's top 50.
- **Not collected**: real names, e-mail, device IDs, location. Your IP address is used only by
  Cloudflare's in-memory rate limiter and is never stored by this service.

Online scores are off in the game until you turn them on.

## Development

Requires Node.js 20+.

```sh
npm install
npm test           # Vitest, running the Worker in the local Workers runtime with simulated R2
npm run typecheck
npm run dev        # local server at http://localhost:8787
```

### Deploying

One-time setup (Cloudflare account with `exit-line.net`):

```sh
npx wrangler r2 bucket create exit-line-scores
npx wrangler r2 bucket create exit-line-replays
npx wrangler r2 bucket domain add exit-line-scores --domain scores.exit-line.net --zone-id <zone id>
npx wrangler secret put TOKEN_SECRET    # a long random string; changing it invalidates all players
```

Then `npm run deploy`. The Worker is reached only at `api.exit-line.net` (no `workers.dev` address).

## License

[GNU AGPL v3.0](LICENSE): if you run a modified version of this service for others, you must
publish your changes.
