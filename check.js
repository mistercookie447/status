'use strict';

// Looks at the website from outside and adds the watcher's list of outages to our own copy.
// Usage: node check.js data.json

const fs = require('node:fs');
const crypto = require('node:crypto');

const FILE = process.argv[2];
const URL = 'https://api.herrhebeler.de/status';
const KEEP = 400 * 86400000;

let data = { outages: [] };
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }

const sleep = time => new Promise(done => setTimeout(done, time));

async function look() {
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(URL, { signal: AbortSignal.timeout(10000), cache: 'no-store' });
      if (!answer.ok) throw new Error('HTTP ' + answer.status);
      const status = await answer.json();
      if (!Array.isArray(status.outages) || !Array.isArray(status.services)) throw new Error('strange answer');
      return status;
    } catch (error) {
      console.log(`Try ${attempt}: ${error.cause?.code || error.message}`);
      if (attempt === 4) return null;
      await sleep(8000);
    }
  }
}

(async () => {
  const at = new Date().toISOString();
  const status = await look();
  const open = data.outages.find(outage => outage.outside && !outage.to);

  if (!status) {
    // Seen only from here. The watcher knows it more exactly, if it lives.
    // Before the watcher has ever answered, there's nothing that could be down.
    if (!open && data.since) data.outages.push({ id: crypto.randomUUID(), service: 'everything', from: at, to: null, outside: true });
  } else {
    if (open) open.to = at;
    const known = new Map(data.outages.map(outage => [outage.id, outage]));
    for (const outage of status.outages) known.set(outage.id, outage);
    const all = [...known.values()];
    // Once the watcher has written down the same outage, ours can go
    const exact = all.filter(outage => !outage.outside && ['everything', 'website', 'internet'].includes(outage.service));
    const same = (a, b) => Date.parse(a.from) - 600000 < Date.parse(b.to || at) && Date.parse(b.from) < Date.parse(a.to || at) + 600000;
    data.outages = all.filter(outage => !outage.outside || !exact.some(other => same(outage, other)));
    data.services = status.services;
    data.since = status.since;
  }

  data.outages = data.outages.filter(outage => !outage.to || Date.now() - Date.parse(outage.to) < KEEP).sort((a, b) => a.from.localeCompare(b.from));
  data.checked = at;
  data.up = Boolean(status);
  fs.writeFileSync(FILE, JSON.stringify(data));
  console.log(status ? 'The website answers' : 'The website does not answer', '-', data.outages.length, 'outages on the list');
})();
