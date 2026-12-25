# Hosting (Render + hosted Postgres)
1. Push to a public GitHub repo. Never commit `.env`.
2. Create a free Postgres database (Neon, for example) and copy its connection string.
3. Render: New, Web Service. Build `npm install`, start `npm start`.
4. Environment: NODE_ENV=production, DATABASE_URL, JWT_SECRET (long random text), ADMIN_EMAIL, ADMIN_PASSWORD, LLM_API_KEY.
5. Alerts (optional): `npx web-push generate-vapid-keys`, then set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.
6. Point an uptime monitor at /api/health every 10 minutes so the free service does not sleep.
7. Check in an incognito window, then run `npx tsx scripts/load.ts https://YOUR-APP.onrender.com`.

The table of balls grows forever. Check database storage before 31 Jan.
