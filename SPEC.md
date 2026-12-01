# mythings — Build Spec

A personal task manager in the spirit of Things 3, built entirely on Cloudflare. This document is a one-shot build brief: an engineer (or coding agent) should be able to build, test and deploy v1 from this file alone.

> **Naming & IP:** "Things" is a trademark of Cultured Code. This project is called **mythings**. Clone the _workflow_ (Inbox → Today → Upcoming → Anytime → Someday → Logbook, Areas/Projects/Headings), not the branding, icons, copy or exact visual design.

---

## 1. Goals

- **Fast and calm.** Every interaction feels instant (optimistic, local-first). Keyboard-first, mouse-friendly.
- **Works offline.** Full read/write offline; syncs when back online.
- **Realtime across devices.** Edit on laptop, see it on phone within ~1s.
- **Installable PWA** on desktop and mobile.
- **Cheap to run.** Fits comfortably in Cloudflare's free / $5 Workers Paid tier for personal use.

### Non-goals (v1)

- Team collaboration / shared lists.
- Native apps, Apple Watch, OS-global quick-entry hotkey.
- Calendar integration (Upcoming shows tasks only).
- Email-to-inbox (listed as v2).

---

## 2. Stack

| Layer          | Choice                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Runtime        | **Cloudflare Workers** (one Worker serves API + static assets)                                         |
| Static hosting | **Workers Static Assets** (SPA mode, `not_found_handling: "single-page-application"`)                  |
| API framework  | **Hono**                                                                                               |
| Global DB      | **D1** — users, sessions, push subscriptions only                                                      |
| Per-user data  | **Durable Object with SQLite storage** (`UserStore`, one instance per user) — all task data lives here |
| Realtime       | DO **WebSocket Hibernation API**                                                                       |
| Scheduling     | DO **alarms** (repeat materialization, reminders)                                                      |
| Files (v2)     | R2 for attachments                                                                                     |
| Frontend       | **React 19 + TypeScript + Vite**, `@cloudflare/vite-plugin`                                            |
| Client store   | **Dexie** (IndexedDB) as the local source of truth + `dexie-react-hooks` `useLiveQuery`                |
| Routing        | TanStack Router                                                                                        |
| Styling        | Tailwind CSS v4 + Radix UI primitives (popover, dialog, context menu)                                  |
| Drag & drop    | `@dnd-kit/core` + `@dnd-kit/sortable`                                                                  |
| Ordering       | `fractional-indexing` (string sort keys)                                                               |
| IDs            | ULID, generated on the client                                                                          |
| Date parsing   | `chrono-node` for natural language ("tmrw", "next fri", "in 3 days")                                   |
| Validation     | `zod` (shared between client and worker)                                                               |
| Tests          | Vitest + `@cloudflare/vitest-pool-workers`; Playwright for e2e                                         |
| Lang/tooling   | TypeScript strict, pnpm, Biome                                                                         |

**Why per-user Durable Objects instead of D1 for tasks:** each user's data is small, strongly consistent, single-writer, and co-located with that user's WebSocket connections. The DO is the sync authority, so there are no cross-request race conditions and no global DB hot spot. D1 holds only the global data needed to authenticate and route to the right DO.

---

## 3. Repo layout

```
mythings/
├─ wrangler.jsonc
├─ package.json
├─ vite.config.ts
├─ shared/                 # imported by both client and worker
│  ├─ schema.ts            # zod schemas + TS types for entities and ops
│  ├─ views.ts             # pure functions that derive list membership (Today, Upcoming…)
│  ├─ repeat.ts            # recurrence rule → next date(s)
│  └─ dates.ts             # local-date helpers (YYYY-MM-DD strings, tz-aware)
├─ worker/
│  ├─ index.ts             # Hono app, routes, DO export
│  ├─ auth.ts              # auth config, logout, session middleware
│  ├─ oauth.ts / google.ts # Continue with Google (OpenID Connect); dev-oidc.ts is a local stand-in for tests
│  ├─ email-signin.ts      # sign-in and sign-up by emailed link or code
│  ├─ user-store.ts        # UserStore Durable Object
│  ├─ db/migrations/       # D1 migrations
│  └─ do-migrations.ts     # SQLite schema migrations inside the DO
├─ src/                    # React app
│  ├─ main.tsx
│  ├─ db/local.ts          # Dexie schema
│  ├─ sync/                # outbox, socket client, pull/push
│  ├─ routes/              # inbox, today, upcoming, anytime, someday, overdue, logbook, trash, project/$id, area/$id, bucket/$id, tag/$id
│  ├─ components/
│  ├─ keyboard/            # shortcut registry
│  └─ styles.css
├─ public/                 # manifest.webmanifest, icons, sw.js
└─ tests/
   ├─ worker/              # vitest-pool-workers
   ├─ shared/              # unit tests for views/repeat/dates
   └─ e2e/                 # playwright
```

---

## 4. Cloudflare config

`wrangler.jsonc`:

```jsonc
{
	"name": "mythings",
	"main": "worker/index.ts",
	"compatibility_date": "2026-10-01",
	"compatibility_flags": ["nodejs_compat"],
	"assets": {
		"directory": "./dist/client",
		"not_found_handling": "single-page-application",
		"run_worker_first": ["/api/*"]
	},
	"d1_databases": [
		{
			"binding": "DB",
			"database_name": "mythings",
			"database_id": "<fill>",
			"migrations_dir": "worker/db/migrations"
		}
	],
	"durable_objects": {
		"bindings": [{ "name": "USER_STORE", "class_name": "UserStore" }]
	},
	"migrations": [{ "tag": "v1", "new_sqlite_classes": ["UserStore"] }],
	"vars": { "APP_ORIGIN": "https://mythings.example.com" }
	// secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, SESSION_SECRET
}
```

---

## 5. Domain model

All task entities live in the user's DO SQLite **and** are mirrored in the client's Dexie DB, using the same shape. Every row has:

```ts
id: string; // ULID, client-generated
createdAt: number; // ms epoch
updatedAt: number; // ms epoch (server-assigned on apply)
deletedAt: number | null; // soft delete → Trash; hard-purged after 30 days
rev: number; // server sequence number of last change (for sync)
```

### 5.1 Life Bucket and Area (2.2.0)

Both are `area` rows: `title`, `sortKey`, `tagIds[]`, `collapsed`, `kind: "bucket"|"area"`, `bucketId|null`.

- **Life Bucket** (`kind: "bucket"`, `bucketId: null`): a big part of life (Work, Family, Personal). Groups areas and projects; holds no tasks itself. Route `/bucket/$id`.
- **Area** (`kind: "area"`, `bucketId` = its bucket): an ongoing responsibility (Health, Home) holding tasks. No deadline; never "completes". No projects.
- Every live area and project sits in a live bucket. The server enforces it (`Applier.placeInBucket`): an area or project sent without a usable bucket (an older app version, an import, a restore whose bucket is gone) goes into the first live bucket, made as "Personal" if there's none; a project put into an area goes into that area's bucket. `kind` can't change after creation. A task's `areaId` must name an area, a project's a bucket (`invalid_reference` otherwise).
- Kept in the old `areas` table and field names so ids, sync, Trash, undo and encrypted titles carry over: a project's `areaId` names its **bucket**.
- **Conversion** (`shared/structure.ts`, run once per account by `worker/life-buckets.ts` when its UserStore starts, and on version-1 export files): an area that held projects becomes a bucket (same id, title, tags); if it also had loose tasks they move into a new area of the same title inside it (same `deletedAt`, so they restore together). Other areas and projects outside areas go into a new "Personal" bucket (only if needed). Changed rows get new revs. Clients open a Dexie v2 that drops `lastRev`, so they fetch everything once.
- Tags: items inherit from their project or area and from that one's bucket.

### 5.2 Project

`title`, `notes` (markdown), `areaId|null`, `status: "open"|"completed"|"canceled"`, `completedAt`,
`when` (see 5.5), `startDate`, `evening`, `deadline`, `sortKey` (within its bucket), `todaySortKey`, `tagIds[]`, `repeat|null`, `repeatTemplateId|null`.
Shows a progress ring = completed / (open + completed) tasks.
Completing a project with open tasks prompts: "Mark remaining as completed / canceled".

### 5.3 Heading

`projectId`, `title`, `sortKey`, `archived: boolean`.
Groups tasks inside a project. "Archive heading" moves it and its done items to the bottom, collapsed.

Implementation notes (milestone 9):
- Completing a project from its progress ring asks what to do with any remaining open tasks ("Mark remaining as Completed / Canceled"); one batch updates them and the project. "Cancel Project" cancels remaining tasks without asking. Reopening a project leaves its tasks as they are.
- A heading can be archived only once nothing under it is open; archived headings sit collapsed at the bottom of the project and can be unarchived. Deleting a heading moves its tasks to Trash with it.
- New projects, areas and Life Buckets come from the sidebar's "+ New List" (a project or area goes into the bucket on screen — its page, or the one holding the open area or project — else the first bucket) or a bucket's menu, and open with the title focused. Projects move between buckets from their menu (with more than one bucket); areas from theirs.

### 5.4 Task

`title`, `notes` (markdown), `status`, `completedAt`,
`projectId|null`, `headingId|null`, `areaId|null` (only when not in a project),
`when`, `startDate`, `evening`, `deadline`, `reminderAt|null` (ms epoch),
`sortKey` (within container), `todaySortKey`, `tagIds[]`, `repeat|null`, `repeatTemplateId|null`.

### 5.5 Scheduling ("When")

```ts
when: "inbox" | "anytime" | "someday" | "scheduled";
startDate: string | null; // "YYYY-MM-DD" in the user's local tz; required when when === "scheduled"
evening: boolean; // only meaningful when it appears in Today
deadline: string | null; // "YYYY-MM-DD"
```

- "Today" in the UI = `when: "scheduled"` + `startDate: today`.
- On local midnight, items with `startDate <= today` simply appear in Today; nothing is rewritten.
- `evening` resets to `false` when an item rolls into a new day (handled client-side on display: evening only applies when `startDate === today`; otherwise treat as false).

### 5.6 ChecklistItem

`todoId`, `title`, `done: boolean`, `sortKey`.

### 5.7 Tag

`title`, `parentId|null` (nested tags), `shortcut|null` (single char, e.g. `"e"`), `sortKey`, `collapsed` (its nested tags are hidden in the sidebar).
Filtering by a parent tag includes its children.

### 5.8 Repeat rule

```ts
repeat: {
  mode: "fixed" | "afterCompletion",
  freq: "daily" | "weekly" | "monthly" | "yearly",
  interval: number,             // every N units
  byWeekday?: number[],         // 0=Sun..6=Sat, weekly only
  byMonthDay?: number,          // monthly/yearly: 1..31, -1 = last day
  byMonth?: number,             // yearly: 1..12 (with byMonthDay; Feb 29 falls back to Feb 28)
  byNth?: { n: 1|2|3|4|-1, weekday: number }, // monthly: "2nd Tuesday", "last Friday"
  deadlineOffsetDays?: number,  // instance deadline = startDate + offset
  reminderTime?: "HH:mm",
  endsOn?: string | null,       // YYYY-MM-DD
  nextDate: string              // next instance's startDate
}
```
Valid combinations: fixed daily has no `by*` fields; fixed weekly may have `byWeekday`; fixed monthly has exactly one of `byMonthDay`/`byNth`; fixed yearly has `byMonth` + `byMonthDay`; `afterCompletion` has none. Weeks for "every N weeks" begin on the user's `weekStart` setting.

A task/project with `repeat` is a **template**: it is hidden from normal lists and shown under Upcoming with a ↻ icon. Instances are copies with `repeatTemplateId` set (title, notes, checklist, tags, project/heading/area copied).
- `fixed`: the DO alarm materializes the instance on `nextDate`, then advances `nextDate`.
- `afterCompletion`: when the current instance is completed or canceled, the template's `nextDate` becomes the completion date + interval; the instance itself is created when that date arrives, just like `fixed`, so a series never has more than one pending instance.
- A project instance copies the template's headings and open tasks (with their checklists).
- An instance on a given date is never created twice, even if the earlier one was deleted. When a series passes `endsOn`, its `nextDate` is parked just past `endsOn`, which hides it from Upcoming.
- Materialize at most one instance ahead. Missed days (server down / long offline) produce only the most recent instance, not a backlog.

### 5.9 Ordering

Every orderable thing has a string `sortKey` from `fractional-indexing`. Moving an item writes one row. Tasks also have `todaySortKey` so Today has its own manual order independent of project order.

---

## 6. Derived lists (pure functions in `shared/views.ts`)

`today` = user's local date. "Open" = `status === "open" && deletedAt === null && repeat === null`.
An item whose project is `someday` (or whose project is not open) is excluded from Today/Anytime.

### 6.1 Lists

| List           | Membership                                                                                            | Grouping / order                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Inbox**      | open, `when === "inbox"`                                                                              | `sortKey`                                                                                                                                                                       |
| **Today**      | open, and (`when === "scheduled" && startDate <= today`) **or** `deadline === today`; an overdue item (`deadline < today`) only if `startDate === today` | Two sections: main, then **This Evening** (`evening`). Ordered by `todaySortKey`. Also includes open projects that meet the same rule. |
| **Upcoming**   | open with `when === "scheduled" && startDate > today`, **plus** repeat templates by `repeat.nextDate` | Next 7 days as individual day headers ("Tomorrow", "Wed 29"), then rest of the month, then by month. Days with no items still render in the 7-day band.                         |
| **Anytime**    | open, `when === "anytime"` or (`scheduled` and `startDate <= today`)                                  | Grouped by Area → Project; loose tasks first. Items also in Today show a ★.                                                                                                    |
| **Someday**    | open, `when === "someday"`                                                                            | Grouped by Area → Project.                                                                                                                                                      |
| **Overdue**    | open, `deadline < today` (tasks in an open project only), any `when`                                   | One group per deadline day, oldest first, each showing "N days overdue". In the sidebar after Someday; `g o`.                    |
| **Logbook**    | `status !== "open"`, not deleted                                                                      | Grouped by `completedAt` day, newest first. Paginate.                                                                                                                           |
| **Trash**      | `deletedAt !== null`                                                                                  | "Empty Trash" button (confirm).                                                                                                                                                 |
| **Project**    | tasks with `projectId`                                                                               | Loose tasks, then each heading; archived headings and repeat templates listed separately.                                                                                      |
| **Area**       | loose tasks in that area                                                                             | Its tasks, then logged ones. A link to its Life Bucket.                                                                                                                        |
| **Life Bucket**| its areas and projects                                                                                | Areas (with open task counts), then projects (with progress ring), then logged projects. No **+**.                                                                             |
| **Deadlines**  | open tasks and projects with a `deadline` (not inside a finished, deleted or repeating project)      | `/deadlines`; in the sidebar only when chosen (§6.5), always in Quick Find. "Overdue" first, then one group per deadline day. A search field narrows it by title, notes, project, area and tags.  |
| **Filter bar** | Every built-in view but Inbox can be narrowed by Life Bucket, area, project and tag (§6.6)            | The four dropdowns are the same in every view; Area and Project unlock once a Life Bucket is picked (2.9.3).                                                                   |

### 6.2 Sidebar badges

Sidebar badge counts: Inbox = count; Today = count, plus a red count of Today items whose deadline is today or past (overdue ones only appear when scheduled for today); Overdue = red count of open overdue items.

### 6.3 Details settled in implementation

Details settled in implementation (`shared/views.ts`):
- **Logbook timing** (setting `logbookTiming`): `"immediately"` (default) moves completed items straight to the Logbook. `"daily"` keeps items completed today in their lists, struck through, and moves them to the Logbook tomorrow.
- **Today order:** items without a `todaySortKey` (never placed in Today) come first, oldest first, then by `todaySortKey`. Grouped by project, a task moves (drag or ⌘↑/↓) only within its own group.
- **New day:** the client's `today` moves at local midnight, and is rechecked whenever the app regains focus or becomes visible (timers pause while a computer sleeps).
- **Upcoming:** the "rest of the month" group covers the month containing the 7th day; repeat templates whose `nextDate` is today or earlier are awaiting materialization and are not shown.
- **Anytime** includes active projects even when they have no visible tasks.
- **Someday** shows someday projects as entries without their tasks, plus someday tasks outside someday projects.
- **Logbook** files a finished project's tasks under the project, and paginates with a `{completedAt, id}` cursor.
- **Trash** lists only top-level deleted items (a deleted project's tasks are restored with it).
- **Tag page filter** (`ctx.tagIds`, the tag's own page) requires every given tag (or a descendant of it); items inherit tags from their project or area and its Life Bucket. The filter bar (§6.6) matches any chosen tag instead.
- **Tag page** (`/tag/$id`, `tagView`) lists open tasks and projects carrying the tag or a descendant, grouped like Anytime, then their repeating tasks and projects (soonest next date first) and a "Show N logged items" toggle for their Logbook items.
- **Sidebar** (`sidebarTree`) shows every live Life Bucket (even empty) with its areas and then its open projects; someday projects are dimmed. Anything not in a live bucket shows above them until the server places it.
- **Anytime, Someday and tag pages** (`GroupedList`) show loose tasks, then each bucket with its areas' and projects' tasks.

These functions take arrays of entities and return view models. They run on the client against Dexie data, and are unit-tested heavily.

### 6.4 View descriptions (2.9.0)

Every built-in view shows one line under its title saying what it is (`VIEWS` in `src/lib/views.tsx`, which also holds each view's title, path and icon):

| View       | Line under the title                                               |
| ---------- | ------------------------------------------------------------------ |
| Inbox      | New tasks land here until you give them a day or a list.           |
| Today      | Tasks planned for today.                                           |
| Upcoming   | Tasks scheduled for a future day, by date.                         |
| Anytime    | Tasks you could do now, with no set day.                           |
| Someday    | Tasks and projects parked for later.                               |
| Overdue    | Tasks whose planned day or deadline has passed.                    |
| Deadlines  | Every open task and project with a deadline, soonest first.        |
| Logbook    | Tasks and projects you've completed or canceled.                   |
| Trash      | Deleted items. They're removed for good after 30 days.             |
| Task Notes | Every task that has notes, in one place.                           |

### 6.5 Sidebar views (2.9.0)

- Inbox, Today, Logbook and Trash are always in the sidebar. The optional views (`OPTIONAL_VIEWS` in `shared/schema.ts`) are `upcoming`, `anytime`, `someday`, `overdue`, `deadlines` and `notes` (Task Notes); setting `sidebarViews` (§10.9) lists the shown ones, and a missing value means `DEFAULT_SIDEBAR_VIEWS` (the first four).
- Sidebar order: Inbox, Today, Upcoming, Anytime, Someday, Overdue, Deadlines, Task Notes, Logbook, Trash (`VIEW_ORDER`, also Quick Find's order for lists). Hiding a view only removes its sidebar row: its route, any `g` shortcut and its Quick Find entry stay, so every view is always reachable.

### 6.6 Filter bar (2.9.0)

Replaces the tag bar (one row of tag chips, "must have every selected tag").

- **Where:** at the top of every built-in view except Inbox: Today, Upcoming, Anytime, Someday, Overdue, Deadlines, Logbook, Trash and `/notes`. On a project's, area's or Life Bucket's page only the Tag dropdown is offered; a tag's page has none (`src/components/FilterBar.tsx`).
- **Dropdowns:** Life Bucket, Area, Project, Tag, each a multi-select popover, always all shown (2.9.3; an empty one says "No tags yet." etc.). Over 8 options adds a "Find a …" field. The trigger reads "Tag", "Tag: shop" (one chosen) or "Tag · 2", highlighted (`bg-accent`) when anything is chosen. "Show all …" clears that dropdown; "Clear filters" (shown while filtering) clears all.
- **Linked (2.9.3):** Life Bucket → Area / Project, top to bottom. Until a Life Bucket is picked, Area and Project are dimmed (dashed border) and open to "Pick a Life Bucket first to see its areas." Once one or more are picked they list only the areas / projects in those buckets, under bucket headings when more than one is picked. Projects belong to a bucket, not an area, so Project depends on the bucket only. Unticking a bucket also drops the areas and projects picked in it. Tags are independent.
- **Matching** (`ListFilter`, `linkedFilter` and `filterMatcher` in `shared/views.ts`): per bucket. `linkedFilter` files each chosen area / project under its bucket (adding the bucket if a URL names an area or project without it; ids that no longer exist match nothing). An item passes the location part if its bucket is chosen and, when areas or projects are picked in that bucket, it is in one of them (OR between the bucket's picked areas and projects); a bucket with nothing picked inside stays whole. So buckets A + B with area a1 (in A) shows a1's items plus all of B. Tags: any chosen tag (OR), and AND with the location part. An item's placement: a task's bucket is its project's bucket, or its area's bucket (or the bucket itself if filed directly in one); a project's bucket is its `areaId`. A Life Bucket therefore matches everything in its areas and projects. Tags match the chosen tags and their descendants (`withNested`) against the item's effective tags (own, plus inherited from project, area and bucket). Headings, areas and buckets that a view lists (Trash, a bucket page) are matched by the same placement.
- **Options:** every view offers every live bucket and tag (2.9.3: Today and Overdue no longer narrow tags to what's in them), and the live areas and projects of the chosen buckets (in each bucket, open projects first, then finished ones, dimmed, for the Logbook and Trash), in sidebar order. On project, area and bucket pages (Tag only) nothing is linked.
- **URL:** choices live in the search params `bucket`, `area`, `project`, `tags` (comma-separated ids, on the root route), so Back, bookmarks and desktop tabs (§10.14) keep them. Changing a choice replaces the history entry rather than adding one.
- **Behaviour while filtering:** new tasks from **+** / Space get the chosen tags; reordering is off (rows can still be dragged to the sidebar); empty states read "Nothing in Today matches these filters." (per view). "Empty Trash" still purges the whole Trash, not just what's shown.

---

## 7. Sync protocol

**Model:** local-first with a server-ordered op log. The client never waits on the network to render a change.

### 7.1 Ops

```ts
type Op = {
	opId: string; // ULID, idempotency key
	entity: "area" | "project" | "heading" | "todo" | "checklist" | "tag";
	entityId: string;
	kind: "upsert" | "delete" | "purge";
	patch?: Record<string, unknown>; // fields changed (upsert); a create sends only the fields set — both sides fill shared defaults (shared/rows.ts)
	clientTs: number;
};
```

### 7.2 Client

1. User action → apply patch to Dexie immediately → append the op to the Dexie `outbox` table.
2. The sync worker (in the page; a Background Sync registration as best-effort) sends outbox ops over the WebSocket in batches of up to 100.
3. Pushes over the socket are one batch at a time: errors for that batch arrive first, then its `ack` (even if every op was rejected); on the ack, delete the batch from the outbox. No ack within 15s, or the socket closing, fails the push, and the next sync uses HTTP.
4. On `changes {rows[], rev}` from the server, upsert the rows into Dexie, **rebasing** them: any still-pending outbox ops for that row are replayed on top of the server row with the same shared `buildRow` the server uses (so derived fields like `when` stay consistent), then store `lastRev`. Rows older than the local copy (`rev` lower) are ignored.
5. On (re)connect: send `hello {lastRev, tz}` → the server replies with all rows where `rev > lastRev` (paged), then live updates. Each `changes` message covers revs `(fromRev, rev]`: the client advances `lastRev` only when `fromRev <= lastRev`, otherwise it applies the rows and sends `hello` again to fill the gap. A `lastRev` ahead of the server gets a full resend (`fromRev: 0`). While the socket is open there is no polling or HTTP pull.
6. If the WebSocket is unavailable, fall back to `POST /api/sync/push` and `GET /api/sync/pull?since=`.
7. A rejected op comes back with the server's current row (`current`, or null if the row doesn't exist); the client replaces its optimistic copy with it (or deletes a rejected create) and reports the error.
8. Local deletes, restores and purges cascade in Dexie the same way as on the server, so Trash and the lists are right while offline.
9. Syncs are single-flight per tab and serialized across tabs with a Web Lock; failures retry with exponential backoff (1s → 60s), and `online`/`visibilitychange` trigger an immediate sync.

### 7.3 Server (UserStore DO)

- Keeps a monotonic `rev` counter in SQLite.
- For each op: skip it if `opId` is already in `applied_ops` (keep the last 10k ops). Otherwise validate it with zod, apply it as a **field-level last-writer-wins merge in server arrival order**, set `rev = ++counter` and `updatedAt = now`, and record the opId. Use one SQLite transaction per batch.
- Broadcast the changed rows to **all** of the user's sockets — including the sender, which gets the canonical (normalized) rows that way — whether the push came over a socket or HTTP. Send that push's errors and then its ack to the sender only.
- Each op succeeds or is rejected on its own, with an error code: `invalid_op` (malformed), `invalid_row` (the merged row breaks a §5 invariant), `missing_reference` (points at a missing or deleted row), `invalid_reference` (a heading from another project), `cycle` (nested tags), `not_found` (delete/purge of an unknown row).
- Normalization before validation, based on what the patch sets: setting `startDate` makes the item `scheduled`; any other `when` clears `startDate` and `evening`; `status` stamps or clears `completedAt` (using `clientTs`); moving a task to an area, project or heading clears the containers it left and takes it out of the Inbox; moving it to the Inbox clears its containers; moving a heading moves its tasks.
- Delete is a soft delete that cascades (bucket → areas and projects; area → loose tasks; project → headings and tasks; heading → tasks; tag → child tags). Children share the parent's `deletedAt`, so restoring the parent (`deletedAt: null`) restores exactly the children deleted with it.
- Purge removes rows permanently (tasks take their checklist items; purged tags are removed from items' `tagIds`) and records a tombstone, so pulls report `purged: {entity, id}[]` alongside `rows`.
- After every batch, due repeat instances are materialized (§5.8) in the same transaction.

### 7.4 WebSocket messages

```
C→S  { type: "hello", lastRev, tz }
C→S  { type: "push", ops: Op[] }   // 1–100 ops
S→C  { type: "ack", opIds, rev }
S→C  { type: "changes", rows: {entity, row}[], purged: {entity, id}[], fromRev, rev, more: boolean }
S→C  { type: "error", opId?, code, message }
```
The Worker authenticates `GET /api/sync/ws` (session + same-origin `Origin`), then forwards it to the user's UserStore, which calls `ctx.acceptWebSocket()` (hibernation) and stores the user's `{tz, weekStart}` with `serializeAttachment`. `"ping"` is answered with `"pong"` by `setWebSocketAutoResponse` without waking the object; the client pings every 25s and reconnects if no pong arrives within 10s. Reconnects back off exponentially with jitter (1s → 30s) and happen immediately on `online`.

---

## 8. HTTP API (Hono, all under `/api`)

| Method | Path                       | Purpose                                                                                             |
| ------ | -------------------------- | --------------------------------------------------------------------------------------------------- |
| POST   | `/auth/email/start`        | `{email, name?, tz?}` → 202 `{challengeId}`; emails a sign-in link (`/email-sign-in?token=`) and a 6-digit code. Same answer and work for any address (2.10.0) |
| POST   | `/auth/email/link`         | `{token}` → `{email}` for the page the link opens (doesn't use the link)                            |
| POST   | `/auth/email/verify`       | `{token}` or `{challengeId, code}` → `{user}` (signed in, replacing any current session), or for an address with no account `{needsName, email}` and a pending sign-up (2.12.0; needs `SIGNUPS_OPEN`) |
| GET    | `/auth/signup`             | the pending sign-up in this browser: `{email, nameHint, google}` (404 `signup_expired`)           |
| POST   | `/auth/signup`             | `{name}` (required) → creates the account (connecting Google if that's how they came), signs in    |
| DELETE | `/auth/signup`             | "Start over": forgets the pending sign-up                                                           |
| GET    | `/auth/oauth/google/start` | `?tz=` → 302 to Google (state, nonce, PKCE S256 kept in the `__Host-mt_oauth` cookie, 10 min) (2.11.0) |
| POST   | `/auth/oauth/google/link`  | recent sign-in → `{url}`: connect Google to the signed-in account                                   |
| GET    | `/auth/oauth/google/callback` | Google's redirect: code → ID token → sign in / create / connect; 303 to `/today`, `/login?error=…` or `/settings?google=…` |
| GET    | `/auth/identities`         | `[{provider, email, createdAt}]` connected to this account                                          |
| DELETE | `/auth/identities/google`  | disconnects Google                                                                                  |
| POST   | `/auth/logout`             | clears session                                                                                      |
| GET    | `/keys`                    | the account's sealed data key `{version, passphraseSalt?, wrappedByPassword, wrappedByRecovery}` (404 if none) |
| PUT    | `/keys`                    | `{version, passphraseSalt?, wrappedByPassword, wrappedByRecovery}` → turns encryption on / replaces keys (recent sign-in) |
| POST   | `/keys/rewrap`             | `{version: 2, passphraseSalt, wrappedByPassword}` → a new passphrase (recent sign-in)               |
| POST   | `/keys/disable`            | turns encryption off (recent sign-in; keys kept so devices can decrypt)                             |
| POST   | `/auth/logout-all`         | ends every session of the user, this one included                                                   |
| GET    | `/me`                      | `{id, email, name, tz, settings, encrypted}`                                                        |
| PATCH  | `/me`                      | update `name`, `tz`, settings                                                                       |
| GET    | `/sync/ws`                 | WebSocket upgrade → forwarded to `USER_STORE.idFromName(userId)`                                    |
| POST   | `/sync/push`               | fallback push: `{ops}` → `{acked, errors, rows, purged, rev}`                                       |
| GET    | `/sync/pull?since=&limit=` | fallback pull → `{rows, purged, rev, more}`; continue from `rev` while `more`                       |
| GET    | `/export`                  | full JSON export of the user's data                                                                 |
| POST   | `/import`                  | JSON import (own format; v2: Things 3 export via its URL-scheme JSON)                               |
| POST   | `/push/subscribe`          | save a Web Push subscription                                                                        |
| DELETE | `/push/subscribe`          | remove it                                                                                           |

**Auth:**
- Sign-in and sign-up by email (2.10.0): one email carries a link and a 6-digit code (`worker/email-signin.ts`, D1 `email_challenges`, one row per address; asking again replaces it). Only hashes are stored (the code hashed with its challenge id). Both work once, for 15 minutes; a code allows 5 tries, counted before comparing, then the challenge is deleted. The link's page only shows the email (`/auth/email/link`); a button posts the token, so scanners and prefetching can't use it up. An unknown address gets a "finish creating your account" email (or, with sign-ups closed, a "no account" email); the response is the same. Accounts have no password (`password_hash` = `!`; passwords were retired in 2.11.0, migration `0008`).
- One sign-in screen (2.12.0): `/login` and `/signup` are the same page. Someone with no account who verifies an emailed code or link, or comes back from Google, gets a pending sign-up (`worker/signup.ts`, D1 `signup_tickets`, hash of a `__Host-mt_signup` cookie, 30 minutes) instead of an account; the account is made only when they give a name (`POST /auth/signup`). Google's name is suggested (`nameHint`); Google sign-ups land on `/welcome`.
- Recent sign-in: changing encryption keys needs a session under 10 minutes old (`requireRecentSignIn`, `worker/session.ts`); otherwise `403 reauth_required` and the app has the person confirm with an emailed code (`ConfirmByEmail`), which replaces the session.
- Continue with Google (2.11.0, `worker/oauth.ts`, `worker/google.ts`): server-side OpenID Connect authorization code flow with PKCE; no Google script on our pages. Scopes `openid email profile`. The ID token is verified with `jose` against Google's JWKS (`iss` accounts.google.com, `aud` = `GOOGLE_CLIENT_ID`, `nonce`, `email_verified`). D1 `identities (provider, subject)` ties Google's `sub` to an account. Signing in: a known `sub` signs in; otherwise an existing account with the same email is linked only if Google is authoritative for it (`@gmail.com`/`@googlemail.com`, or an `hd` claim), else `google_email_in_use` (sign in by email, then connect in Settings); otherwise a pending sign-up and the name step at `/welcome`. Connecting from Settings needs a recent sign-in; a `sub` belongs to one account (`google_taken`). With `GOOGLE_CLIENT_ID=fake` and `DEV_MAILBOX=true`, `worker/dev-oidc.ts` stands in for Google (loopback only); the test servers set this (`scripts/test-dev-vars.sh`).
- Sessions: a random 32-byte token in an `HttpOnly; Secure; SameSite=Lax` cookie; store only its SHA-256 in D1; 30-day sliding expiry, and at most 180 days after sign-in.
- Rate limits (Workers Rate Limiting binding, `wrangler.jsonc`): sign-in emails 5/min per IP and per address (`SIGNUP_LIMITER`); checking codes and links 5/min per IP (`LOGIN_LIMITER`).
- Longer limits in D1 (`worker/limits.ts`): sign-in emails to one address at most once a minute and 5 times a day.
- Check `Origin` against `APP_ORIGIN` on state-changing requests and on the WS upgrade.
- _Single-user alternative:_ put the whole app behind **Cloudflare Access** and derive the user from the email claim of the `Cf-Access-Jwt-Assertion` JWT, verified against the team's certs (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`). Make this switchable with `AUTH_MODE=password|access`.

### 8.5 End-to-end encryption and passcode (2.0.0)

Opt-in per account (Settings → Security). Goal: the server, its backups and logs never hold the user's words in plain text, and a device can be locked so its local copy is unreadable.

**What's encrypted.** Text fields only, per `shared/crypto/fields.ts`: `title` of every entity, `notes` of tasks and projects. Everything the server needs to run repeats, reminders, cascades and the Trash (dates, `repeat`, `reminderAt`, status, ids, sort keys, `tagIds`, tag `shortcut`) stays readable.

**Envelope.** AES-256-GCM with a random 12-byte IV: `e1:<base64(iv ‖ ciphertext ‖ tag)>` (`shared/crypto/envelope.ts`). AAD is `"<entity>.<field>"`, not the row id, so the server can copy ciphertext into repeat instances and the client can import copies. Empty strings stay empty. The row schemas accept either plain text (old limits) or an envelope (cap sized for the plain limit × 3 UTF-8 bytes, base64); plain-text limits are checked on the device before encrypting.

**Keys.**
- *Password keys* (before 2.11.0): `master = PBKDF2-SHA256(password, SHA-256("mythings/v1/" + email), 600k)`; HKDF → `authKey` (once used to sign in) and `encKey`. Passwords are gone, but version 1 encryption keys are still sealed with `encKey` (`deriveAccountKeys`, kept for that).
- *Encryption passphrase* (2.10.0): chosen when turning encryption on, separate from sign-in, at least 8 characters (checked on the device). Version 2 keys: `PBKDF2-SHA256(passphrase, random 16-byte salt, 600k)` (`derivePassphraseKey`), salt in `user_keys.passphrase_salt`. Version 1 keys (turned on before 2.10.0) keep `encKey` from the email-salted password derivation, so their passphrase is the old password; changing it moves them to version 2.
- *Data key (DK)*: random AES-256 key per account. D1 `user_keys` holds it sealed twice: under the passphrase key (column `wrapped_by_password`, AAD `dk.password`, both named from when it was the password) and under the recovery key's HKDF key (AAD `dk.recovery`). `users.encrypted` is the switch.
- *Recovery key*: 20 random bytes as 32 base32 characters (no 0/1/I/O), grouped by 4. Shown once, before the keys are uploaded.
- *Device copy* (`src/crypto/deviceKeys.ts`, IndexedDB `mythings-keys`): DK sealed under a non-extractable device AES key (so the service worker can open it for reminders), or, with a passcode, under `PBKDF2(passcode, random salt, 600k)`. 10 wrong passcodes in a row delete the record; the passphrase unlocks again. Signing out deletes it.

**Where encryption happens (client).** `SyncEngine.apply` encrypts upsert patches before its IndexedDB transaction (`options.encrypt` = `encryptForSync`), so Dexie, the outbox and every request only ever hold ciphertext; `useViewData`/`useChecklist` decrypt after reading, with an envelope→text cache (`src/crypto/session.ts`). Locked (encrypted account, no key): text writes throw `EncryptionLocked` and the outbox waits.

**Server enforcement.** `UserContext.encrypted` (from `users.encrypted`, pushed to open sockets via `updateUser`) makes `Applier.upsert` reject a patch with plain text in an encrypted field: `encryption_required`. `flushOutbox` keeps such ops queued (not rolled back), stops, and the engine re-reads `/me`; the device then shows Unlock, and queued plain text is encrypted in place before the next flush.

**Turning on / off.** On: `PUT /keys` (needs a recent sign-in), then `reconcileEncryption` (`src/crypto/reconcile.ts`) runs on every device after a full sync with an empty outbox and rewrites any plain-text field as an encrypted upsert (Trash included). Off: `POST /keys/disable`, then the same pass writes decrypted text back. Keys stay so devices can still read leftovers.

**Unlocking.** A device without the key shows Unlock: passphrase → `GET /keys` → unwrap (version 1 with the email-salted key, version 2 with the salt). The recovery key opens DK and then asks for a new passphrase (`POST /keys/rewrap`), which is how a forgotten passphrase is reset. "Start over" puts a new DK, passphrase and recovery key in place; old envelopes show 🔒.

**Elsewhere.** Reminders carry the envelopes (`bodyEntity` says whose title the body is); the service worker decrypts with the device key or shows a generic notice; envelopes too long for a push are left out. Export is decrypted on the device; import is planned on the device (`planImport` with decrypted tag names) and applied through the engine. Background Sync encrypts queued text with the device key when there's no passcode.

**Passcode / app lock.** Only with encryption on. Auto-lock after 0/1/5/15 minutes without input or in the background (`mythings:autoLock`); locking drops the in-memory key and decrypt cache and unmounts the app; reloading always asks.

**Limits.** The web app's code is served by the same server, so this protects stored data, backups and logs, not against a malicious server changing the code. Metadata listed above is visible. Backups from before encryption was on expire on Cloudflare's schedule.

**D1 schema:**
```sql
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL,
  tz TEXT NOT NULL DEFAULT 'UTC', settings TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL, user_agent TEXT);
CREATE TABLE push_subscriptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL);
```

**DO SQLite schema:** one table per entity (columns as in §5; arrays such as `tag_ids` and `repeat` stored as JSON text), plus:
```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);      -- rev counter, tz, schema version
CREATE TABLE applied_ops (op_id TEXT PRIMARY KEY, rev INTEGER NOT NULL);
CREATE INDEX idx_<entity>_rev ON <entity>(rev);             -- for pulls
```

---

## 9. Alarms (inside UserStore)

The DO keeps a single alarm set to the earliest of:
- **next local midnight** in the user's tz → materialize `fixed` repeat instances due today; purge Trash items older than 30 days; trim `applied_ops`.
- **earliest pending `reminderAt`** → send Web Push to all of the user's subscriptions (fetch them from D1), then mark the reminder as sent.

Recompute the alarm after any op that touches `reminderAt`/`repeat`, and after a tz change.

Implementation notes (milestone 12):
- The alarm is recomputed after every push and `hello` (cheap), and the DO stores the user's `{userId, tz, weekStart}` from those requests so it can work later. Daily housekeeping runs on every wake (it's idempotent).
- Sent reminders are recorded per task with their time, so moving a reminder makes it due again. Reminders missed by more than an hour (set in the past, or the DO couldn't run) are recorded but not sent.
- Expired subscriptions (404/410 from the push service) are deleted. Notifications open the task's project, or Today.
- The client asks for notification permission only when a reminder is saved (the Save click carries the prompt), never on load; with permission already granted it re-registers its subscription on start. A small `public/sw.js` handles `push` and `notificationclick` until the PWA service worker (milestone 13) takes over.
- A reminder moves with its task's start date (same local time) and is removed when the task loses its date. Repeat templates use the rule's `reminderTime`.
- Sync fix found here: a `changes` broadcast now lists the op ids it already includes (`opIds`), and the sender drops them from its outbox before rebasing. Otherwise a broadcast arriving before its ack replayed the op over fields the server had changed (e.g. a repeat's advanced `nextDate`). Send Web Push with VAPID using a Workers-compatible library (e.g. `@block65/webcrypto-web-push`).

---

## 10. UI / UX

### 10.1 Layout

- **Sidebar** (collapsible; a drawer on mobile): Inbox, Today, then the optional views the user shows (by default Upcoming, Anytime, Someday, Overdue; Deadlines and Task Notes can be added, §6.5), Logbook, Trash; then Life Buckets with their areas and projects nested; then Tags, nested under their parents; an arrow on a Life Bucket or a tag with nested tags hides what's inside (synced; a count shows how many are hidden; visiting one inside opens it again); drag to reorder; "+ New List" button at the bottom (project, area or Life Bucket). Its top row holds the **Hide sidebar** button, at the right; while the sidebar is hidden (or closed, on a phone) the top bar shows **Show sidebar** in its place, and focus moves to whichever button undoes the press (`Shell.tsx`).
- **Main pane:** list title (editable for projects/areas), the view's one-line description for built-in views (§6.4), project notes, the filter bar (§6.6), then items.
- **Mobile:** bottom-right floating **+** button. Swipe right on a row to set When; swipe left to delete.

### 10.2 Task row

- Collapsed: checkbox, title, then right-aligned indicators — tags, checklist progress (2/5), notes icon, deadline flag (red when overdue), ★ when in Today (in non-Today lists), ↻ when repeating.
- Click/Enter → **expands inline** (not a modal) into a card: title, checklist, and a footer with buttons: When (calendar icon), Move (or a chip naming its list), Tags, Checklist, Deadline, Focus (§10.13), Open in Task Notes, More. Notes are not shown in the card (since 2.7.0); they're edited on the task's Task Notes page (§10.10). Click outside or press Esc → collapse.
- Completing: the checkbox animates; the item stays in place (struck through) for ~1.5s, then leaves Today/Anytime. In Projects it stays visible until the day ends.

### 10.3 "When" popover

Options: Today ★, This Evening ☾, a mini calendar, Someday, plus a text field parsed by chrono ("next mon", "in 2 weeks", "dec 3"). Footer: "Add Reminder" (time picker), "Repeat…" (opens the repeat editor). The same popover is reused for Deadline (calendar + text only).

Implementation notes (milestone 8):
- The **+** button adds a task inline to the current list and opens it (Inbox, Today, Upcoming → tomorrow, Anytime, Someday, a project, area or tag; tags chosen in the filter bar (§6.6) are applied). Quick Entry (§10.4) is separate.
- A new task closed while still blank (no title, notes or checklist) is discarded, as in Things.
- Return in the title closes the card; Escape or ⌘↵ anywhere in it does too. Title and notes save 400ms after typing stops and when the card closes.
- Checklist: Return adds an item below, Backspace on an empty item removes it; items reorder by dragging a grip handle (its own dnd-kit context, `src/components/Checklist.tsx`; pointer + keyboard sensors) or ⌘↑/⌘↓ inside an item, writing only the moved item's `sortKey`.
- Completing from a row or card waits 1.5s before saving (unchecking in that window cancels it); reopening from the Logbook is immediate. Pending completions are saved if the page is hidden.
- The When popover's "Add Reminder" and "Repeat…" footer arrive with milestone 12 (reminders and the repeat editor).
- Trash rows have Restore; "Empty Trash" asks for inline confirmation and purges the top-level entries.

### 10.4 Quick Entry

`Ctrl/⌘ + Space`-style in-app shortcut (use `Alt+Space` in the browser) or **+** → a centered modal: title, notes, When, Tags, list picker. Inline tokens in the title are parsed and stripped:
- `#tag`
- `@today` / `@tomorrow` / `@someday` / `@<date phrase>`
- `!<date>` → deadline
- `/Project Name` → move to project (fuzzy match)

Saving with no list goes to the Inbox, or to the current list if one is open. Also handle the PWA `share_target` → open Quick Entry prefilled with the shared title/url.

### 10.5 Quick Find

Typing any printable key while no input is focused opens a command palette that searches lists (every built-in view, including any hidden from the sidebar, §6.5), projects, areas, tags and tasks (title + notes). Search runs client-side with a simple fuzzy scorer over Dexie data. Enter opens the result.

### 10.6 Keyboard shortcuts

⌘ = Ctrl on Windows/Linux. Avoid browser-reserved combos (⌘N, ⌘T, ⌘W): use the alternatives below.

| Action                                         | Key                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| New task (below selection)                    | `Space` or `Alt+N`                                                  |
| New heading (in project)                       | `Alt+Shift+N`                                                       |
| Quick Entry                                    | `Alt+Space`                                                         |
| Open / collapse selected                       | `Enter` / `Esc`                                                     |
| Move selection                                 | `↑ ↓`; `Shift+↑↓` extends selection                                 |
| Reorder selected                               | `⌘↑ / ⌘↓`                                                           |
| Complete / Cancel                              | `⌘K` / `⌘Alt+K`                                                     |
| When popover                                   | `⌘S` (preventDefault)                                               |
| Deadline                                       | `⌘Shift+D`                                                          |
| Start Today / This Evening / Anytime / Someday | `Alt+T` / `Alt+E` / `Alt+R` / `Alt+O`                               |
| Move to list                                   | `⌘Shift+M`                                                          |
| Tags                                           | `⌘Shift+T`; tag shortcut char toggles while in the tag picker       |
| Delete                                         | `Backspace` / `Delete`                                              |
| Go to Inbox…Logbook                            | `⌘1`…`⌘6` (plus `g i`, `g t`, `g u`, `g a`, `g s`, `g l` sequences) |
| Undo / Redo                                    | `⌘Z` / `⌘Shift+Z`                                                   |
| Shortcut help                                  | `?`                                                                 |

**Undo:** keep an in-memory stack of inverse ops (last 50), applied through the normal op pipeline.

Implementation notes (milestone 11):
- Shortcuts don't fire while typing in a field (⌘Z there is the field's own undo), except Quick Entry's ⌥Space. Space/Enter on a focused button, link or checkbox keep their native behaviour. Browsers reserve some combos in a normal tab (e.g. Chrome's ⌘1…⌘8 and ⌘⇧T); they work in the installed app, and the `g` sequences cover navigation everywhere.
- Quick Find vs. `g` sequences: after `g` the app waits 0.8s; `i t u a s l` navigate, anything else opens Quick Find with both characters.
- Selection: a plain click selects and opens a task; ⌘/Ctrl-click toggles, Shift-click selects a range in page order; ↑/↓ move and Shift+↑/↓ extend it. With 2+ selected (or when a shortcut opens a panel) a bar offers When, Move, Tags, Deadline, Complete and Delete for all of them. The open card has its own ⌘K, ⌘⌥K, ⌘S, ⌘⇧D and ⌘⇧T.
- Undo: every change records the previous values of whatever it changed (by comparing rows before and after), so cascades and normalization undo correctly; undoing a create moves it to Trash. Redo is the undo of the undo. Purges aren't undoable, and entries whose rows were purged since are skipped.
- Quick Entry tokens: `#tag` is one word (new tags are created); `@…`, `!…` and `/…` phrases run to the next token, so tokens go after the title. Tokens that don't parse stay in the title; markers only count at the start or after a space (`a@b.com`, `and/or` are left alone).
- Tag shortcut characters are set from the tag page's menu (along with renaming, nesting under another tag, and deleting with Undo; nesting, reordering and deleting also work from the sidebar, §10.7). In a tag picker, pressing a tag's key toggles it while the search field is empty; Shift types the letter instead. A key used by another tag moves to the new one.

### 10.7 Multi-select & drag

- Click, Shift-click and ⌘-click select multiple rows; bulk actions apply to all selected rows.
- Drag rows to reorder; drag onto a sidebar item to move them (onto Today = schedule today; onto Someday; onto a project/area; onto Trash = delete).
- Dropping into Today places the items at the top of the main section.

Implementation notes (milestone 10):
- Reorderable lists: Inbox, Today and This Evening (by `todaySortKey`), a project's loose tasks and each heading, an area's tasks, a bucket's areas and projects, and the sidebar's buckets, areas and projects. Dragging between lists on the same page moves the item (heading ↔ loose, Today ↔ This Evening, which schedules for today when needed). Rows in Anytime, Someday, Upcoming and tag pages can be dragged onto the sidebar but not reordered there.
- Sidebar tags (`src/dnd/tagMoves.ts`): drag a tag onto the middle of another to nest it (end of its children; a collapsed parent opens), onto its top/bottom quarter to place it before/after it under the same parent, or onto Trash to delete it (asks, naming nested tags). Moves into itself or a descendant do nothing. Right-click a tag for **Move out of “parent”** and **Delete Tag…**.
- Sidebar targets: Inbox, Today (top of the main section), Anytime, Someday, Logbook (completes a task), Trash, any project or area (tasks go to the end), any Life Bucket (projects and areas go to the end). Upcoming is not a target. Projects can't be dropped onto the Logbook, which would skip the remaining-tasks prompt.
- Only the moved item gets a new key, unless the list's keys are missing, duplicated or not valid fractional keys; then the list is renumbered in one batch (`src/editing/reorder.ts`).
- Reordering is off while the filter bar (§6.6) has any choice (items can still be dragged to the sidebar), since renumbering a filtered subset could scramble the hidden items.
- Mouse drags start after 6px of movement, touch drags after a 250ms press. Keyboard reordering is ⌘↑/⌘↓ (milestone 11).

### 10.8 Visual direction (original, not a copy)

- Light and dark themes following `prefers-color-scheme`, with a manual toggle.
- Neutral background, generous whitespace, 15px base text, a system font stack.
- One accent color for selection and focus; yellow star for Today (with a darker edge on light backgrounds); blue for Upcoming; teal for Anytime; amber for Someday; red only for overdue items, deadlines and due counts; green for completed progress. View icon colors are theme variables (`--done`, `--someday`, `--anytime`, `--today-edge`) picked to stand out at least 3:1 from the page, sidebar and selected row in both themes.
- Rounded square checkboxes; round progress rings for projects.
- Subtle 150–200ms transitions; respect `prefers-reduced-motion`.
- Max content width ~720px, centered.
- Accessible: full keyboard operation, visible focus rings, ARIA roles on lists, rows and popovers, and contrast of at least 4.5:1.
- Focus (2.9.4): one accent outline for everything that takes keyboard focus, from a base-layer rule in `src/styles.css` that any component's own outline utilities override; menu options show it inset, so focus doesn't look like hover.
- Shared styles (2.9.4): buttons, fields, links and centred dialogs take their classes from `src/components/ui.ts`, and Settings rows from `src/components/SettingsRows.tsx`, so screens can't drift apart. Controls are at least 44px to tap on touch screens; small ones (chips, switches, checkboxes) keep their look and extend the tap area instead.
- Anything that can hold a popover (the phone drawer, the selection bar, top-anchored dialogs) is positioned without a transform, so the popover's bottom sheet spans the screen.

### 10.9 Settings

Time zone (auto-detected), week start day, theme, long task titles ("wrap" / "oneLine"), "Group tasks in Today by project", Logbook move timing ("immediately" / "daily"), sidebar views, notification permission, export/import, how you sign in, sign out of all devices.

Sections, top to bottom: Appearance, Date & time, Lists, Sidebar (2.9.0), Notifications, Data, Security, Account, About.

Layout (2.9.2): each section is a grouped panel (`--panel`, a step off the page colour in both themes, with inputs on `--bg` so they read as inset) under a small uppercase heading, with an optional note under the panel. A sticky row of section links sits under the top bar (scrolls sideways on phones, wraps from `md`), jumps to a section (smoothly unless reduced motion) and marks the current one from the scroll position (the last section at the bottom). Rows are at least 48px; settings with buttons or choices stack their control under the label below `sm`, so text keeps the full width (this fixed the cramped Security text on phones). Full width is hidden below `md` (phones always use the whole width). Disabled buttons turn grey rather than fading their colour; "Sign out everywhere…" is a red outline button. About is a version row plus link rows (What's new, Privacy Policy, Terms of Service).

_Implementation notes (milestone 14):_
- `/settings` (sidebar gear, ⌘,), loaded on demand. Changes apply at once and are saved with `PATCH /me`, which also hands the new time zone and week start to the UserStore (alarms, repeats); the client re-sends `hello` with the new zone. Offline, a change is put back with a message.
- Theme: `data-theme` on `<html>` overrides `prefers-color-scheme`; mirrored to `localStorage` (`mythings:theme`) and applied by an inline script in `index.html` before first paint. Colors that depend on the theme (accent, overdue) are CSS variables, with `--on-accent` / `--on-overdue` for text on them, picked for 4.5:1 contrast in both themes.
- Sidebar views (setting `sidebarViews`, synced, 2.9.0): an array of optional view ids, `upcoming | anytime | someday | overdue | deadlines | notes`; missing means the default first four (`DEFAULT_SIDEBAR_VIEWS`). Settings → Sidebar has a "Show …" switch per optional view (Inbox, Today, Logbook and Trash always show) and "Reset sidebar to default", which writes the default list. See §6.5.
- Long titles (setting `longTitles`, synced): `"wrap"` (default) or `"oneLine"`. `AuthGate` sets `data-titles="one-line"` on `<html>`, and `styles.css` truncates `.long-title` (task rows, area rows on a bucket page) with an ellipsis. The open task's title and checklist items are auto-growing textareas that always wrap.
- Export (`GET /api/export`) is every row, Trash included, as `{format: "mythings-export", version: 2, exportedAt, data: {tag, area, project, heading, todo, checklist}}`. Import (`POST /api/import`) adds copies with fresh ids (`shared/transfer.ts`): references are remapped, top-level tags are matched by title, and trashed rows (and rows that need them) are left out. It's applied in batches of 200 ops so each broadcast stays small. Version 1 files (before Life Buckets) are converted first (§5.1).
- Swipes (touch only): right opens When for the row, left moves it to the Trash with an Undo toast. Decided after 10px; mostly vertical moves scroll, long presses still drag.
- Animations: cards, popovers, dialogs, toasts and page changes fade or slide in over 150–180ms; `prefers-reduced-motion` turns all motion off.
- Accessibility: checked with axe-core on every list, the settings page, dialogs, popovers, the mobile drawer and the login page in both themes (no violations). Selected rows use `aria-current` (buttons can't be `aria-selected`).
- Vendor libraries are split into their own chunks (`vite.config.ts`), so no chunk is much over 250 kB. The Task Notes editor (`prosemirror`, `tiptap`, `markdown` chunks) loads on demand and is fetched 2 s after start-up.

### 10.10 Task Notes (2.4.0; called Scratch Pad until 2.4.1)

A task's `notes` is its Task Notes: a Notion-style editor (TipTap 3, `src/notes/`) whose document is stored as **Markdown**, so the data model, sync, encryption (notes are an encrypted field), export, import and repeats are unchanged.

- Blocks: paragraphs, headings 1–3, bulleted/numbered lists, task lists (`- [ ]`), quotes, code blocks, dividers, GFM tables, and two Pandoc-style blocks: `:::toggle` (first child is the summary; `{open="false"}` when collapsed) and `:::callout`. Marks: bold, italic, strike, code, links (autolinked).
- Insert with Markdown input rules or the "/" menu (`src/notes/slash.ts`, `@tiptap/suggestion`). Tables get a row/column bar while the cursor is in one.
- The editor only writes back when the user edits, so existing notes aren't rewritten by opening them. Saving: 400 ms after typing stops, when the card closes or the page unmounts, and on `pagehide`.
- `/notes` lists tasks with notes (not in Trash), newest `updatedAt` first, with a search over title + plain text of the notes (`src/notes/plain.ts`, client-side so it works with encryption). `/notes/$todoId` shows one task's notes full-page, with its checklist above them as a separate section (same component as the card; "N of M" done, "+ Add item", or "Add checklist" when empty). Opened from the top bar, Quick Find ("Task Notes"; notes-only matches show a snippet) and `g n`; in the sidebar only when chosen (§6.5, since 2.9.0). The list has the filter bar (§6.6).
- Project notes stay a Markdown textarea.
- `/scratch` and `/scratch/$todoId` (2.4.0 links) redirect to `/notes`.

### 10.12 Today means today (2.5.0)

- `isInToday`: scheduled with `startDate === today` and not overdue. A deadline alone doesn't put an item in Today; nothing overdue is ever in Today.
- `isMissed` (planned for an earlier day) and `isOverdue` (deadline passed) together are `isLate`; Overdue lists both, grouped by `lateness().date` (the earlier slip). Rows show "Planned <day>" for a missed day.
- The When picker hides Today for overdue items and greys out today on its calendar; Alt+T, bulk When and dropping onto Today skip them with a message. Typed past dates (`parseWhen` → `past`) are refused in the When field and Quick Entry.
- This Evening is retired: `evening` stays in the schema for old data and is ignored; "tonight" means today.
- New List asks which Life Bucket for a project or area (the one on screen first and picked; skipped with one bucket; "New Life Bucket…" creates one). The Task Notes button toggles back to the page you came from.

### 10.11 Layout settings (2.4.1)

- **Full width** (setting `fullWidth`, synced, default off): list pages (`LIST_PAGES` in `Shell.tsx`: the lists, project, area, Life Bucket, tag and Task Notes pages) drop the 720px column. Toggled from the top bar (desktop only) and Settings → Appearance.
- **Tags section** (setting `tagsCollapsed`, synced): the sidebar's Tags heading has the same arrow and hidden count as a Life Bucket; visiting a tag or adding one opens it. Settings changes from outside Settings go through `useSaveSettings`.

### 10.13 Focus Mode (2.7.0; a single countdown since 2.8.0)

- One focus session per device, on one task, kept in localStorage (`mythings:focus:<userId>`; the last length in `mythings:focus-minutes`). Never synced and no history is stored. Timer logic is DOM-free in `src/focus/timer.ts`; `FocusProvider` ticks it and shares it across browser tabs via `storage` events. Sessions stored by 2.7.0 (Normal/Pomodoro) are dropped.
- Always a countdown: before starting, pick 15/25/45/60/90 min or 1–240 custom; while running, Pause/Resume and +5 min. At zero it stops (`finish`), chimes if visible (Web Audio, `src/focus/chime.ts`), and offers Complete task, +5 min (runs again), Start again (same length; earlier time is banked in the total) and End focus.
- UI (`src/focus/FocusScreen.tsx`): a full-screen Radix dialog (title, clock, progress, length picker before start, controls, checklist, read-only notes with "Edit in Task Notes", "Complete task and end focus"). Escape or Minimize → a pill at the bottom (left on phones, centred from md). The browser tab title is prefixed with the time left while running. Started from the card's Focus button / ⌥F and from the Task Notes page; ends if the task is deleted.
- Push alerts: while the countdown runs, the client `PUT /api/push/focus {endpoint, at, kind: "focus"}` for its own subscription (checked against `push_subscriptions`, `at` within 3 h); pause/finish/end sends `DELETE`. The Durable Object keeps one row per endpoint in `focus_alerts`, includes `MIN(at)` in its alarm, sends a fixed text push ("Focus time's up", no task text) to that endpoint only, and drops alerts more than 15 minutes late. Unsubscribing deletes the endpoint's alert. (`kind: "break"` is still accepted from 2.7.0 clients.)
- The open task card (2.7.0) no longer shows notes; notes are written on `/notes/$todoId`.
- Rows (2.7.0): the title block has a minimum width (~12rem) and the indicators wrap onto a line below it on narrow screens.

### 10.14 Tabs (desktop, 2.8.0)

- At ≥ 1024px a tab strip (`src/tabs/TabStrip.tsx`) sits above the page. Each tab is an app path; the URL is always the active tab's path, and navigating changes only the active tab (`TabsProvider`). Pure state helpers in `src/tabs/tabs.ts` (open next to the active tab, close → neighbour, last tab stays, wrap-around stepping, `moveTab` reordering, max 12). Tabs reorder by dragging (2.10.1): a small pointer drag in `TabStrip` (6px threshold, window listeners while pressed, Esc cancels, the click ending a drag is swallowed), not dnd-kit, so it can't interfere with the list drag and drop. Stored per device in `mythings:tabs:<userId>`; on load the current URL becomes the active tab's path. Only same-origin, non-`/api/` paths are kept.
- Opening in a new tab: ⌘/Ctrl-click or middle-click on any same-app link (a document capture listener), middle-click on a task row (`/notes/:id`) or project row (`/project/:id`), and "Open in New Tab" in the card's ⋯ menu. ⌘-click on rows still selects.
- Shortcuts (capture phase, desktop only): ⌘T / Ctrl+T (browsers usually keep it in a normal tab), ⌥⌘T / Ctrl+Alt+T new tab (Today); ⌥⌘W close; ⌥⌘← / ⌥⌘→ previous/next; ⌥⇧⌘← / ⌥⇧⌘→ move the active tab (2.10.1, `shiftActive`, stops at the ends). Tab names come from the page (list name, or the project/area/bucket/tag/task title).
- Below 1024px there's no strip and "open in new tab" just navigates; stored tabs are kept for when the window is wide again.

---

## 11. Offline & PWA

- `manifest.webmanifest`: name, icons (192/512/maskable), `display: standalone`, `share_target`.
- Service worker (Workbox via `vite-plugin-pwa`): precache the app shell; network-only for `/api/*`.
- Show a small "Offline — changes will sync" pill when disconnected, and an outbox count while syncing.
- On first login on a new device, pull a full snapshot before showing lists (with a loading skeleton).

_Implementation notes (milestone 13):_
- `vite-plugin-pwa` with `injectManifest`: the service worker is `src/sw.ts` (precache + SPA navigation fallback, `/api/*` never cached, Web Push handlers). Updates use `registerType: "prompt"`: a toast offers **Reload** when a new version is waiting.
- Icons come from `public/favicon.svg` via `@vite-pwa/assets-generator` (`pwa-assets.config.ts`).
- Share target is `GET /share?title&text&url`; it opens Quick Entry over the Inbox, prefilled (a URL in `text` moves to the notes).
- Offline start: the last `/me` profile is kept in `localStorage` (`mythings:user`, never the session). If `/me` can't be reached the app starts with it; a 401 clears it. A device that has never signed in shows a "You're offline" screen and retries when back online.
- `SyncStatus.hasSnapshot` is true once a pull (or streamed `changes`) reaches the server's latest rev, and is remembered via `meta.lastRev`. Lists stay on the skeleton until then.

---

## 12. Testing

**Unit (`tests/shared`)** — the logic most likely to be wrong:
- `views.ts`: membership for every list across edge cases — deadline today but `startDate` in the future (→ Today), deadline past (→ Overdue, and Today only if scheduled for today), someday project children, evening rollover, completed projects, deleted parents.
- `repeat.ts`: daily/weekly multi-day/monthly-by-day (31st → short months clamp to last day)/monthly nth weekday/last weekday/yearly Feb 29; `afterCompletion`; `endsOn`; DST transitions in `America/New_York` and `Australia/Sydney`.
- Title token parser (Quick Entry).
- Fractional index moves.

**Worker (`tests/worker`, vitest-pool-workers):**
- Auth flow, session expiry, rate limiting.
- UserStore: idempotent ops, LWW merge, cascade delete/restore, invariant enforcement, `rev` ordering, pull pagination.
- Two WebSocket clients: an op from A is broadcast to B and not echoed to A.
- Alarm: materializes a fixed repeat at midnight in the user's tz; reminder fires a push (mock fetch).

**E2E (Playwright):**
- Sign up → add to Inbox via Quick Entry with `#tag @tomorrow` → appears in Upcoming under Tomorrow.
- Create area → project → heading → tasks; drag to reorder; reload; order persists.
- Two browser contexts: a change in one appears in the other in under 2s.
- Go offline, make 5 edits, go online → all synced, no duplicates.
- Keyboard-only run through the core flow.

_Implementation notes (pre-deploy):_
- `pnpm e2e` runs Playwright (`e2e/`) in the installed Google Chrome against a production build served by `scripts/e2e-server.sh`, which starts from empty local state in `.wrangler/e2e` (dev data is never touched). Each test signs up its own account.
- Specs: Quick Entry tokens → Upcoming; area → project → heading → tasks with drag reordering across a reload; realtime between two devices (<2s); 50 offline edits (creates, a rename, a completion) with no loss or duplicates; keyboard-only flow; theme and export/import; tag editing and shortcuts; mobile drawer and swipes; Background Sync after the app is closed.
- Background Sync (§7.2): when changes are stuck offline the page registers `mythings-outbox`; if no app window is open when the connection returns, the service worker pushes the outbox itself (same code as the engine, `src/sync/outbox.ts`), under the same Web Lock, and only for the user the session cookie belongs to.

---

## 13. Build order (milestones)

Build in this order; each milestone ends green on tests.

1. **Scaffold:** Vite + React + Hono Worker + `@cloudflare/vite-plugin`, wrangler config, D1 migration, Biome, Vitest pools. `pnpm dev` serves the app and `/api/health`.
2. **Auth:** signup/login/logout/me, session middleware, login page.
3. **Shared core:** zod schemas, `views.ts`, `dates.ts`, `repeat.ts`, with full unit tests.
4. **UserStore DO:** SQLite migrations, op apply, rev, invariants, HTTP push/pull. Worker tests.
5. **Client data layer:** Dexie schema, outbox, an `useOps()` mutation API, pull/push over HTTP.
6. **Realtime:** WebSocket hibernation, hello/changes/ack, reconnect with backoff.
7. **Shell UI:** sidebar, routing, all list views, read-only.
8. **Editing:** inline row expansion, create/complete/delete, notes, checklist, tags, When/Deadline popovers with chrono.
9. **Areas/Projects/Headings:** CRUD, progress rings, project completion prompt.
10. **Ordering & DnD:** fractional keys, dnd-kit within lists and onto the sidebar, `todaySortKey`.
11. **Keyboard:** shortcut registry, multi-select, undo/redo, Quick Find, Quick Entry with token parsing.
12. **Repeats & reminders:** repeat editor UI, DO alarms, Web Push + VAPID, notification permission flow.
13. **PWA/offline:** service worker, manifest, share target, offline indicator.
14. **Polish:** dark mode, animations, mobile gestures, accessibility pass, export/import, settings.
15. **Deploy:** `wrangler d1 migrations apply --remote`, `wrangler secret put …`, `wrangler deploy`, custom domain.

---

## 14. Acceptance criteria (v1 done when…)

- [ ] All lists in §6 behave per the table, verified by unit tests.
- [ ] Every action in §10.6 works from the keyboard.
- [ ] Creating, editing and completing a task re-renders in <16ms locally (no network wait).
- [ ] An edit on device A is visible on device B in <2s on a normal connection.
- [ ] 50 offline edits sync without loss or duplication after reconnecting.
- [ ] Repeating tasks appear on the correct local date across a DST change.
- [ ] Reminders arrive as push notifications within 1 minute of `reminderAt`.
- [ ] Lighthouse PWA installable; accessibility score ≥ 95.
- [ ] `pnpm test` and `pnpm e2e` pass; `wrangler deploy` succeeds from a clean clone using the README steps.

---

## 15. v2 ideas

Email-to-Inbox (Cloudflare Email Routing → Worker → Inbox), attachments in R2, calendar overlay in Today/Upcoming (ICS subscription), Things 3 import, shared projects (multiple users per DO), AI "brain-dump to tasks" via Workers AI, a Raycast/Alfred extension using a personal API token.
