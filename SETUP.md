# Setting up Family Hub

This guide gets the family command center running at its own web address, with a login for each
grown-up, shared lists that update live on every phone and the wall tablet, and (optionally) your
Google Calendar and Gmail shown read-only.

You don't need to write any code. Everything below is clicking through websites, and every service
used is free for a family-sized app. Allow about 45 minutes for steps 1 to 4, and another 30 for
Google in step 5.

| Step | What it gives you | Account needed |
| --- | --- | --- |
| 1. Supabase | The family's shared data and logins | Sign in with GitHub |
| 2. Vercel | The web address the app lives at | Sign in with GitHub |
| 3. Connect them | Logins work and emails link back to the app | – |
| 4. Invite the family, install on phones and tablet | – | – |
| 5. Google Calendar and Gmail (optional) | Your Google events and school emails on the Today page | Your Google account |

> Website menus change from time to time. If a button has moved, look for the words in quotes nearby.

---

## 1. Supabase: the family's shared data and logins

1. Go to **supabase.com**, choose **Start your project**, and sign in with GitHub.
2. Choose **New project**. Give it a name like `family-hub`, make up a strong database password
   (save it in your password manager, you won't need it day to day), and pick the region
   **London** (or the closest to you). Press **Create new project** and wait a minute or two.
3. In the left sidebar open **SQL Editor**, then **New query**.
4. Open the file [`supabase/schema.sql`](supabase/schema.sql) in this repository, press the
   **copy** button, paste it into the Supabase query box, and press **Run**. It should say
   "Success. No rows returned".
   Then do the same with [`supabase/live_updates.sql`](supabase/live_updates.sql), which keeps
   live updates private to each family, and then [`supabase/membership.sql`](supabase/membership.sql),
   which lets the family change its invite code, remove someone, or leave (on the Family tab).
5. Open **Project Settings** (the cog), then **API Keys** (or **Data API**). Keep this tab open: you'll
   copy two things from it in step 2:
   - the **Project URL** (looks like `https://abcd1234.supabase.co`)
   - the **anon public** key, or on newer projects the **publishable** key (starts with `sb_publishable_`).
     Both are safe to put in a website. **Never** use the `service_role` or **secret** key.

## 2. Vercel: put the app on the web

1. Go to **vercel.com** and sign up with GitHub (the free **Hobby** plan is fine).
2. Choose **Add New… → Project**, find **family-hub** in the list and press **Import**.
   If it isn't listed, choose **Adjust GitHub App Permissions** and allow Vercel to see that repository.
3. Vercel will spot that it's a **Vite** app. Leave the build settings as they are.
4. Open **Environment Variables** and add these two (name on the left, value on the right):
   - `VITE_SUPABASE_URL` = the Project URL from step 1.5
   - `VITE_SUPABASE_ANON_KEY` = the anon/publishable key from step 1.5
5. Press **Deploy**. After a minute you'll get an address like `family-hub-xyz.vercel.app`. That's your app.
   You can choose a nicer name later in **Settings → Domains**.

Whenever a change is merged into the `main` branch on GitHub, Vercel updates the app by itself.
If you ever change an environment variable, go to **Deployments**, open the ⋯ menu on the newest one,
and choose **Redeploy** so the change takes effect.

## 3. Connect Supabase to your new address

Back in Supabase:

1. Open **Authentication → URL Configuration**.
2. Set **Site URL** to your Vercel address, for example `https://family-hub-xyz.vercel.app`.
3. Under **Redirect URLs** press **Add URL** and add the same address followed by `/**`
   (for example `https://family-hub-xyz.vercel.app/**`). Save.

This makes the "confirm your email" and "reset password" emails open your app.

## 4. Invite the family and install it

1. Open your app address and choose **Create an account**. Supabase emails a confirmation link;
   open it, then sign in.
2. Choose **First one here? → Start our family**. You'll land on the **Family** tab: check the
   names (Mayank, Ania, Eli and Avi are already filled in), adjust the colours if you like and press **Save family**.
3. The Family tab shows an **invite code**. Send the other grown-up the app link and the code. They create
   their own account, choose **Joining your family?** and type the code. Kids don't need logins to appear
   on the calendar; give an older child a login only if you'd like them to tick off their own to-dos.
4. **Once everyone has joined**, stop strangers from creating accounts: in Supabase open
   **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. (Strangers could
   never see your family's data anyway, but this keeps things tidy.)

**Install on phones:**
- iPhone or iPad: open the app in **Safari**, tap **Share**, then **Add to Home Screen**.
- Android: open it in **Chrome**, tap the **⋮** menu, then **Install app** (or **Add to Home screen**).

**Wall tablet:** install it as above and sign in. On the **Family** tab tick **Keep the screen on**,
and in the tablet's own settings set auto-lock to **Never** and plug it in. The app refreshes the family
data by itself.

## 5. Google Calendar and Gmail (optional, read only)

The app asks Google only for **read-only** permission. It can see calendar events and email
subjects, but it cannot create, change, send or delete anything. Each person connects their own Google
account on their own device, and nothing from Google is saved in the shared family data.

1. Go to **console.cloud.google.com** and sign in with your Google account. Accept the terms if asked.
2. At the top, open the project picker and choose **New project**. Name it `Family Hub` and press **Create**.
   Make sure it's selected in the picker afterwards.
3. Turn on the two Google services: open **APIs & Services → Library**, search for **Google Calendar API**,
   open it and press **Enable**. Do the same for **Gmail API**.
4. Open **Google Auth Platform** (sometimes shown as **OAuth consent screen**) and press **Get started**:
   - App name `Family Hub`, your email as the support and contact email.
   - Audience: **External**.
   - Agree and **Create**.
5. Still in Google Auth Platform:
   - **Audience → Test users → Add users**: add the Gmail address of each family member who will
     connect Google. Only these people can connect while the app is in "Testing", which is what we want.
   - **Data Access → Add or remove scopes**: tick `.../auth/calendar.readonly` and `.../auth/gmail.readonly`, then **Update** and **Save**.
6. **Clients → Create client**:
   - Application type: **Web application**, name `Family Hub web`.
   - **Authorised JavaScript origins → Add URI**: your Vercel address, e.g. `https://family-hub-xyz.vercel.app`
     (no slash at the end).
   - Press **Create** and copy the **Client ID** (ends in `.apps.googleusercontent.com`).
     You don't need the client secret.
7. Put the Client ID in the app: it is already set in `src/google.js` for this family. For a different Google project, add a Vercel environment variable `VITE_GOOGLE_CLIENT_ID` = that Client ID, then **Redeploy** (see step 2).
8. Open the app, press **Connect Google** on the Today page, and pick your account. Google will warn
   that the app **isn't verified**: that's expected for a private family app. Choose **Continue**, and
   allow the read-only access it lists.
9. On the **Family** tab, tick which calendars to show and say whose each one is, so the colours and
   person filter work.

### 5b. Keep Google connected (recommended)

Without this, Google's read-only access lasts about an hour and you have to press **Connect Google**
again. With it, you connect once per family login and it stays connected on every device where you're
signed in, including the wall tablet.

1. **Google Cloud → Google Auth Platform → Clients →** your web client:
   - Under **Authorised redirect URIs** press **Add URI** and add your app address with a slash at the
     end, e.g. `https://family-hub-xyz.vercel.app/`. Press **Save**.
   - Under **Client secrets** press **Add secret** (or copy the existing one). Copy it somewhere safe for step 3.
     Keep this private: never paste it into the app's code or a chat.
2. **Google Auth Platform → Audience:** press **Publish app** and confirm, so the status says
   **In production**. Don't submit for verification. This stops Google from ending sign-ins after 7 days;
   you'll still see the "Google hasn't verified this app" screen when connecting, which is fine.
3. **Supabase → SQL Editor → New query:** paste [`supabase/google_tokens.sql`](supabase/google_tokens.sql)
   and press **Run**. Do the same with [`supabase/google_accounts.sql`](supabase/google_accounts.sql)
   (it lets a family connect several Google accounts, see 5c). Then open **Project Settings → API Keys** and copy the **service_role** key
   (on newer projects, the **secret** key, starting `sb_secret_`). Keep this private too.
4. **Vercel → Settings → Environment Variables:** add these two, ticked for **Production**. These two
   *should* be marked **Sensitive**:
   - `GOOGLE_CLIENT_SECRET` = the client secret from step 1
   - `SUPABASE_SERVICE_ROLE_KEY` = the key from step 3

   Then **Deployments → newest Production → ⋯ → Redeploy**.
5. Open the app, sign in, and connect an account on the **Family** tab (see 5c). It takes you to Google's page and back.

Saved Google sign-ins are kept on the server and can only read. **Disconnect** next to an account on
the Family tab removes it and tells Google to revoke it.

### 5c. Several Google accounts

On the **Family** tab, under **Google accounts**:

- **+ Family account** connects a shared Google account (say, the family Gmail). Connect it once and
  everyone signed in to your family sees its calendars and emails, on every device and the wall tablet.
- **+ My own account** connects your personal Google account. Only you see it, whenever you're signed in.

You can add more than one of each. Under **Google calendars**, tick which calendars to show; each one
says which account it comes from. A calendar shared with two accounts appears once.

If you had connected Google before this, that account now shows as **Only you**. To make it the family
one instead, press **Disconnect** next to it and connect it again with **+ Family account**.

### 5d. Trips from booking emails and the calendar

With Google connected, the **Trips** tab looks through travel booking emails (flights, hotels, Airbnb,
trains, car hire) and the calendar (Gmail's own "Flight to …" and "Stay at …" events, and multi-day
events like "Ski trip") and saves new trips for you, marked "Added from your bookings". Edit or
delete them like any trip. A later booking for a trip you already have is added to that trip, and a
trip you delete never comes back. It checks at most every 6 hours for the whole family (or tap
**Check now**) and only reads emails it hasn't seen before. Google is only read, never changed.

Most airlines, hotels, Booking.com and Airbnb hide a machine-readable copy of the booking in their
emails, and the app reads that by itself. To also read booking emails that don't have it, give the
app a Claude API key (optional, a few pence a month):

1. Go to **console.anthropic.com**, sign in or sign up, add a little credit under **Billing**, then
   open **API keys** and press **Create key**. Copy it.
2. In **Vercel**: your project, **Settings → Environment Variables**. Add `ANTHROPIC_API_KEY` with the
   key as its value, tick **Sensitive**, and save.
3. **Deployments → ⋯ → Redeploy** on the latest one, so the app picks it up.

Only booking-looking emails without that hidden booking data are sent to Claude, each one only once.

## 6. Add anything (optional, uses the same Claude key)

The **+ Add anything** button at the top opens one box for everything that arrives in a message,
an email or on paper. Paste the text, add a screenshot, photo, PDF or saved email (`.eml`), or tap
**Speak** and say it. Claude suggests what to add: events, to-dos, groceries, reminders, trips,
bookings for a trip you already have, recipes, dinners and school holidays. Each suggestion
shows as a card with **Add**, **Edit** and **Skip**; nothing is saved until someone taps.

It needs the Claude key from step 5, plus a counter that caps how many times each family can use
Claude in a month (the trip email reader counts too):

1. In **Supabase**: **SQL Editor → New query**, paste everything in `supabase/ai_usage.sql`, press **Run**.
2. Optional: in **Vercel**, add `AI_MONTHLY_LIMIT` to change the cap from 300 reads per family a month.

Sharing in: on Android, once Family Hub is installed on the home screen, it appears in the **Share**
menu of other apps (photos, messages, email). Share a screenshot or text to it and the box opens with
it ready to read. iPhone doesn't let home-screen apps receive shares, so paste or upload instead.
**Speak** uses the browser's own dictation (Chrome, Edge and Safari); on other browsers, use your
keyboard's microphone button.

---

## Trying it without any setup

If you open the app before doing steps 1 to 3 it runs in **try-it-out mode**: everything works, but it's saved
only in that one browser and isn't shared. The banner at the top says so.

## Running it on your own computer (for developers)

```bash
npm install
cp .env.example .env.local   # fill in the values, or leave them empty for try-it-out mode
npm run dev
```

### Checking families can't see each other (isolation test)

`npm run test:isolation` signs up synthetic families on a **local** Supabase (or a staging
project with `ISOLATION_TEST_STAGING=yes`) and checks that live updates, and later membership
changes, never cross from one family to another. Never point it at the real project.

```bash
npx supabase init && npx supabase start          # needs Docker
# apply every file in supabase/ with psql (schema.sql, live_updates.sql, membership.sql, then the rest)
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... npm run test:isolation
```
