'use strict';
const { createStore } = require('./db');
const { createApp, seedDemo, bootstrapAdmin } = require('./app');

async function main() {
  const store = createStore(process.env);
  const admin = await bootstrapAdmin(store, process.env);
  if (admin) console.log(`Konto admina gotowe: ${admin.username} (${admin.email})`);
  if (process.env.SEED_DEMO === 'true') {
    const n = await seedDemo(store);
    if (n) console.log(`Dodano ${n} ogłoszeń przykładowych.`);
  }
  const port = Number(process.env.PORT || 3000);
  const server = createApp({ store, env: process.env });
  server.listen(port, () => {
    console.log(`KOPciuszek UK server działa na porcie ${port} (baza: ${store.kind})`);
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
