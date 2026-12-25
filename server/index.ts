import 'dotenv/config';
const { start } = await import('./app');
const port = Number(process.env.PORT) || 3000;
await start(port);
console.log(`Krikbuzz Live on http://localhost:${port}`);
