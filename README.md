# Split Signal: The Last Transmission

After the research vessel Meridian crashes on an uncharted moon, its crew must restore auxiliary power, life support, internal communications, and its rescue data link before transmitting a MAYDAY. Engineering and Flight receive different station keys, so players must exchange information through the built-in suit-radio chat before the mission can progress. The order of Life Support, Comms, and Data Link changes between rooms; after each repair, each role receives a different private trace fragment. Share and combine both clues to choose where the crew travels next. Engineering and Flight must select the same destination before the ship can move. Wrong keys and wrong agreed routes also build connection strain: every second mistake before the next repair drops the newest restored system offline, and the crew must reconnect it. The successful repair clears the strain. Hull signal drains with time and mistakes; the crew loses at 25% integrity.

For 2–6 players. Join by room code from a phone or laptop; no account or install required.

## Run locally

Requires Node.js 20 or newer. From this folder:

```sh
npm start
```

Open `http://localhost:3000` in two separate browser sessions, create a room in one, join from the other, and start the emergency procedure.

## MVP architecture

- A single Node process owns room membership, role assignment, private station keys, validation, timers, integrity, and mission progression.
- Server-Sent Events synchronize public state. Each snapshot includes only the requesting player’s own station key.
- HTTP actions handle key submissions and room chat. Reconnecting clients fetch the latest room snapshot.
- Built-in text chat is a short-range suit-radio fallback while shipboard internal comms are offline. Voice is not included in this build.
- Room state is in memory; restarting the server ends active missions. Use a host that supports a persistent Node process and long-lived SSE connections.

## Hosting preparation

Railway is temporarily pausing new account registrations, so the current fallback deployment profile targets Render from a private GitHub repository. `render.yaml` configures a single Node web service with the app's health check. Render's free service sleeps after 15 minutes without inbound traffic and can restart, which clears active rooms held in memory; see [DEPLOYMENT.md](DEPLOYMENT.md) for launch steps and caveats.

## Submission assets

- Title: Split Signal: The Last Transmission
- Cover: `cover.svg`
- Description and current submission status: `../SPLIT_SIGNAL_PLAN.md`
- Deadline: October 30, 2026 at 11:59 PM Pacific Time.
- Hosting profile: Render (`render.yaml`) via a private GitHub repository; public service not created.
- Public URL: pending owner approval, deployment, and a public two-player smoke test.
