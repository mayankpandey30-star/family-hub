# Family Hub

A family command center for the kitchen wall and everyone's phones: today's schedule with a big clock,
a week view, shared to-do and grocery lists, reminders, and one colour per person with a tap-to-filter
person bar. It can also show your Google Calendar events and recent school or appointment emails,
and copy an event into Google Calendar when you tick a box.

- Installs like an app on iPhone, Android and tablets (it's a Progressive Web App).
- Each grown-up has their own login; everyone in the family sees the same data, updated live.
- Gmail is read-only. Calendar is read, plus adding an event only when you tick "Also add to Google Calendar". The app never changes or deletes anything in Google.

**To set it up, follow [SETUP.md](SETUP.md).** No coding needed.

## How it's built

| Part | What it uses |
| --- | --- |
| The app | Plain JavaScript, HTML and CSS, bundled with [Vite](https://vite.dev) |
| Logins and shared data | [Supabase](https://supabase.com) (free tier): email + password accounts, Postgres with row level security, live updates |
| Hosting | [Vercel](https://vercel.com) (free Hobby plan), deploys automatically from `main` |
| Google | Google Identity Services in the browser, scopes `calendar.readonly`, `calendar.events` (add events on request) and `gmail.readonly` |

```
index.html            page shell
src/main.js           screens: Today, Week, To-dos, Reminders, Family, sign in, family setup
src/store.js          Supabase (shared) or this-browser-only storage
src/google.js         Google Calendar (read + add on request) and Gmail (read only)
src/style.css         the wall-planner look
public/               app manifest, offline service worker, icons
supabase/schema.sql   database tables and access rules (run once in Supabase)
```

Without Supabase settings the app runs in try-it-out mode, saving to the current browser only.
