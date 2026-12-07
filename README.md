<p align="center"><img src="docs/banner.svg" alt="Time Clock — employee time tracking and shift management" width="100%" /></p>

# Time Clock

A full-stack employee time-tracking application with two parts in one codebase: a **shared clock-in kiosk** that employees use with a short PIN, and a **manager portal** for reviewing, correcting, printing, and exporting hours.

**[Why it exists](#why-it-exists) · [Features](#features) · [How it works](#how-it-works) · [Security and passwords](#security-and-passwords) · [Architecture](#architecture) · [Run locally](#run-locally) · [Limitations](#project-status-and-limitations)**

## Why it exists

I built Time Clock for a small business that wanted to track employee hours with a system that was **simple to use and cheap to run**. Commercial time-clock products typically charge per employee per month and bundle payroll features the business did not need. The goal here was the opposite: a focused tool where employees tap a PIN on a shared tablet, and the owner gets accurate, printable timesheets, running on a single small web service plus Cloud Firestore.

The application was originally built in Google AI Studio and deployed through it. This repository is the cleaned-up, documented version of that project.

## Features

### Employee kiosk

- **PIN-based clock-in:** employees enter a 4 to 6 digit passcode on a large, touch-friendly keypad (a physical keyboard works too).
- **Full shift flow:** Clock In, Start Lunch, End Lunch, and Clock Out, with only the buttons that make sense for the employee's current state.
- **Auto clock-in for forgotten taps:** if an employee enters their PIN for the first punch of a new day but never taps **Clock In**, the kiosk shows a 10-second countdown after 60 seconds and then clocks them in automatically. They can tap **Cancel** at any time. Automatic punches are never made for people already clocked in or on lunch, and each one is tagged **Auto** in the manager portal and on printed reports so managers can tell it apart from a deliberate tap.
- **Walk-away protection:** other greeting screens return to the PIN pad after a minute without a punch, so a name and buttons are never left on display.
- **Wrong-PIN handling:** a wrong PIN clears itself after the error is shown, and the pad also clears when switching modes.
- **Remote punch (optional):** employees a manager has approved can punch from their own device. The kiosk records GPS coordinates and a street address, and manager timesheets link to the location.
- **Built for an always-on tablet:** the layout fits a landscape 1024x768 tablet without scrolling. A background keep-alive worker pings the server every 25 seconds and requests a screen wake lock so the kiosk does not sleep or go stale. A small "Reconnecting..." indicator appears only when the server cannot be reached, and failed requests retry with clear recovery messages.

### Manager portal

- **Employee management:** add, edit, deactivate, and reactivate employees, set or reset PINs, and choose who may punch remotely.
- **Timesheets:** filter by date range (with quick presets for today, this week, this month, last month, and all time) and optionally by employee. Each row shows the date, clock-in, lunch, clock-out, hours, and status flags. Locations appear only for remote punches, as a compact link.
- **Manual corrections:** edit any time entry with a 12-hour time picker; edited entries are marked as manually edited.
- **Printable timesheets:** one click produces a clean US Letter report with one page per employee, a hours summary, location notes, flag markers, and optional business name and logo. The browser's print dialog can also save it as a PDF, and the document title becomes the default file name.
- **Revision flags:** shifts that were never closed are flagged for review instead of silently producing wrong hours.
- **Monthly archive:** export any month as the same per-employee printable report (Print / Save as PDF) or as a CSV with matching columns, sorted by employee or by date in either direction. An export-before-purge check keeps a month from being deleted until it has been exported.
- **Light and dark themes:** the manager portal has a theme toggle; the kiosk stays dark.

## How it works

1. An employee enters a PIN. The server hashes it and looks up the matching active employee.
2. The server works out the employee's current state from their latest time entry: not clocked in, clocked in, on lunch, or back from lunch. The kiosk shows only the valid next actions.
3. Each punch is validated on the server (for example, you cannot clock out while on lunch or start a second shift while one is open) and saved with its time and location.
4. At the end of each business day, shifts that were never closed are closed automatically and flagged for manager review.
5. Managers sign in with a separate passcode, review and correct entries, and print or export them.

Shift math, "today" boundaries, and automatic clock-outs all use a single configurable business timezone (default `America/Los_Angeles`), so results do not depend on the timezone of a tablet or server.

## Security and passwords

**Employee PINs are never stored in readable form.** When a PIN is created or changed, the server runs it through a keyed hash (HMAC-SHA256) and saves only the resulting hash in the database. When an employee enters a PIN at the kiosk, the server hashes what was typed and compares it to the stored hash. Details worth knowing:

- **Keyed with a secret held outside the database.** The hash key is derived from the `MANAGER_SESSION_SECRET` environment variable. Someone who only gets a copy of the database sees a list of hashes and cannot reverse them, or even brute-force them offline, without also having the server's secret.
- **Deterministic by design.** The same PIN always produces the same hash, which is what lets the kiosk find an employee from a PIN alone and lets the system guarantee that two employees never share one.
- **Automatic migration.** Older records that stored plain-text PINs are converted to hashes automatically the first time the server starts.
- **Changing the secret invalidates PINs.** Because the key comes from `MANAGER_SESSION_SECRET`, rotating that secret makes every stored PIN stop working, so set it once and keep it safe.

**The manager passcode is not stored in the database at all.** It is set in the `MANAGER_PASSCODE` environment variable and checked with a constant-time comparison. The app refuses manager logins until one is configured. After login, the manager receives an HMAC-signed session token that is also keyed from `MANAGER_SESSION_SECRET`.

**Brute-force throttling.** Kiosk PIN lookups and manager logins are rate limited per client IP.

**Honest caveat:** a 4 to 6 digit PIN has a small number of possibilities. Hashing protects the stored data, and rate limiting slows guessing, but the PIN should be treated as a convenience for a shared kiosk, not as strong authentication. See [limitations](#project-status-and-limitations) for the database-rules work that is still outstanding.

## Architecture

```mermaid
flowchart LR
    Employee[Employee] --> Kiosk[React kiosk]
    Manager[Manager] --> Portal[React manager portal]
    Kiosk --> API[Express API]
    Portal --> API
    API --> Store[(Cloud Firestore)]
    API --> CSV[Monthly CSV export]
```

| Layer | Technologies |
| --- | --- |
| Interface | React 19, TypeScript, Tailwind CSS v4, Lucide icons, Motion |
| Application server | Node.js, Express, cookie-parser |
| Persistence | Firebase Cloud Firestore |
| Tooling | Vite, tsx, esbuild, TypeScript |
| Hosting | Any Node.js host; originally deployed via Google AI Studio (Google Cloud Run) |

```text
src/
  components/kiosk/       Employee clock-in experience
  components/manager/     Employees, timesheets, printable report, and archives
  components/common/      Shared dialogs, inputs, and error boundaries
  utils/                  Time, location, authentication, theme, and keep-alive helpers
server/
  routes/                 Kiosk and manager API endpoints
  auth.ts                 Signed manager sessions and PIN hashing
  db.ts                   Firestore access and shift processing
  rateLimit.ts            Per-IP request throttling
  demoStore.ts            In-memory data store used by demo mode
  demoSeed.ts             Synthetic employees and time entries
server.ts                 Express entry point and Vite integration
```

## Run locally

Use a recent Node.js version supported by the dependencies and a separate Firebase project containing synthetic development data.

```bash
git clone https://github.com/Data-Driven-Motors-G80/employee-time-clock-system.git
cd employee-time-clock-system
npm install
cp .env.example .env
cp firebase-applet-config.example.json firebase-applet-config.json
```

1. Fill in `firebase-applet-config.json` with your development Firebase web-app configuration and Firestore database ID.
2. Set `MANAGER_PASSCODE` in `.env`.
3. Generate a session secret with `openssl rand -hex 32` and place it in `MANAGER_SESSION_SECRET`.
4. Review the database-access limitations below before connecting a database.

```bash
npm run dev
```

Open **http://localhost:3000** for the kiosk, or **http://localhost:3000/#manager** for the manager portal.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express with Vite development middleware |
| `npm run lint` | Run TypeScript checking (`tsc --noEmit`) |
| `npm run build` | Build the frontend and bundle the server |
| `NODE_ENV=production npm start` | Serve the production build |

The server requires Node.js hosting; GitHub Pages alone cannot run the Express API. Local `.env` files and the active Firebase configuration are excluded from version control.

## Demo mode and printing

Try the app without Firebase using synthetic data (nothing is saved):

```bash
DEMO_MODE=true MANAGER_PASSCODE=demo MANAGER_SESSION_SECRET=$(openssl rand -hex 32) npm run dev
```

Employee PINs in demo mode are `1111`, `2222`, `3333`, and `4444`. In the manager portal, filter timesheets by date range and optionally by employee, then click **Print** for a clean report (or choose *Save as PDF*). Set `VITE_BUSINESS_NAME` and `VITE_BUSINESS_LOGO_URL` in `.env` to brand the printout.

## Engineering notes

- **Separate user workflows:** kiosk and manager components share a typed model while using distinct API routes.
- **Connection recovery:** API helpers retry transient failures and provide user-facing recovery messages.
- **Time handling:** shift calculations and automatic clock-out processing use a configurable business timezone, defaulting to `America/Los_Angeles`.
- **Archive lifecycle:** monthly CSV export and download tracking support the archive-purge workflow.

## Project status and limitations

This repository is a portfolio snapshot, not a production-ready payroll or attendance service. The original application was exported from Google AI Studio; this repository adds project documentation and removes embedded deployment configuration and authentication defaults.

The Express server talks to Firestore through the client SDK without a signed-in user, so the included `firestore.rules` must still permit unauthenticated access to the application collections. Anyone who obtains the web config could read or write those collections directly. **Use only synthetic data in an isolated development project.** Before handling real employee data, move server access to the Firebase Admin SDK with a service account and lock the rules down to deny all client access, and review session revocation and input validation. Employee PINs are hashed and attempts are rate limited, but a 4-6 digit PIN is a small keyspace and should be treated as a convenience, not strong authentication. Publishing this source does not change any existing deployment or database rules.

### Next steps

- Switch server data access to the Firebase Admin SDK and deny all direct client access in `firestore.rules`.
- Add automated coverage for shift transitions, time calculations, and archive exports.
- Review accessibility and mobile kiosk behavior across devices.
