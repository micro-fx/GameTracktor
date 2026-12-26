const PLATS = ['PC', 'PS5', 'Xbox', 'Switch'], FORMS = ['Physical', 'Digital'];
// Optional detail: the store for PC, the console generation for Switch.
const EXTRAS = {PC: ['Steam', 'Xbox', 'GOG', 'Epic', 'Ubisoft', 'EA', 'Battle.net', 'Cracked', 'Other'], Switch: ['Switch 1', 'Switch 2']};

export const table = async db => {
  await db.prepare(`CREATE TABLE IF NOT EXISTS games (
  user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, list TEXT NOT NULL,
  platform TEXT NOT NULL, format TEXT NOT NULL, image TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user, id))`).run();
  // Databases made before this column existed get it added; existing games are kept.
  try { await db.prepare(`ALTER TABLE games ADD COLUMN extra TEXT NOT NULL DEFAULT ''`).run(); }
  catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  for (const column of [`status TEXT NOT NULL DEFAULT 'backlog'`, `genre TEXT NOT NULL DEFAULT ''`, `about TEXT NOT NULL DEFAULT ''`]) {
    try { await db.prepare(`ALTER TABLE games ADD COLUMN ${column}`).run(); }
    catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
};
const STATUSES = ['playing', 'backlog', 'completed'];
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';

export const valid = g => !!g && typeof g.id === 'string' && /^[\w-]{1,40}$/.test(g.id)
  && typeof g.name === 'string' && g.name.trim() !== '' && g.name.length <= 120
  && PLATS.includes(g.platform) && FORMS.includes(g.format) && ['owned', 'wish'].includes(g.list);

export const upsert = (db, user, g) => db.prepare(
  `INSERT OR REPLACE INTO games (user, id, name, list, platform, format, image, extra, status, genre, about) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
).bind(user, g.id, g.name.trim(), g.list, g.platform, g.format,
  typeof g.image === 'string' && g.image.startsWith('https://') && g.image.length <= 500 ? g.image : '',
  EXTRAS[g.platform]?.includes(g.extra) ? g.extra : '',
  STATUSES.includes(g.status) ? g.status : 'backlog', text(g.genre, 60), text(g.about, 1200));
