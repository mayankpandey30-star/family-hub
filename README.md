# Family Hub

A family command center for the kitchen wall and everyone's phones: today's schedule with a big clock,
a week view, shared to-do and grocery lists (a to-do can have a time to be reminded at), and one colour per person with a tap-to-filter
person bar. It can also show your Google Calendar events and recent school or appointment emails,
**read only**.

- Installs like an app on iPhone, Android and tablets (it's a Progressive Web App).
- Each grown-up has their own login; everyone in the family sees the same data, updated live.
- Google Calendar and Gmail are read-only. The app never creates, changes, sends or deletes anything in Google.

**To set it up, follow [SETUP.md](SETUP.md).** No coding needed.

## How it's built

| Part | What it uses |
| --- | --- |
| The app | Plain JavaScript, HTML and CSS, bundled with [Vite](https://vite.dev) |
| Logins and shared data | [Supabase](https://supabase.com) (free tier): email + password accounts, Postgres with row level security, live updates |
| Hosting | [Vercel](https://vercel.com) (free Hobby plan), deploys automatically from `main` |
| Google | Google Identity Services in the browser, scopes `calendar.readonly` and `gmail.readonly` only |

```
index.html            page shell
src/main.js           screens: Today, Week, School, Meals, Trips, To-dos, Family, board, sign in, family setup
src/store.js          Supabase (shared) or this-browser-only storage
src/google.js         read-only Google Calendar and Gmail
src/style.css         the wall-planner look
public/               app manifest, offline service worker, icons
api/google/           server functions that keep lasting read-only Google sign-ins (family-shared and personal)
supabase/schema.sql   database tables and access rules (run once in Supabase)
supabase/google_accounts.sql  private table for those Google sign-ins (google_tokens.sql is the older one)
```

Without Supabase settings the app runs in try-it-out mode, saving to the current browser only.
