const PLATS = ['PC', 'PS5', 'Xbox', 'Switch'], FORMS = ['Physical', 'Digital'];

export const table = db => db.prepare(`CREATE TABLE IF NOT EXISTS games (
  user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, list TEXT NOT NULL,
  platform TEXT NOT NULL, format TEXT NOT NULL, image TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user, id))`).run();

export const valid = g => !!g && typeof g.id === 'string' && /^[\w-]{1,40}$/.test(g.id)
  && typeof g.name === 'string' && g.name.trim() !== '' && g.name.length <= 120
  && PLATS.includes(g.platform) && FORMS.includes(g.format) && ['owned', 'wish'].includes(g.list);

export const upsert = (db, user, g) => db.prepare(
  `INSERT OR REPLACE INTO games (user, id, name, list, platform, format, image) VALUES (?,?,?,?,?,?,?)`
).bind(user, g.id, g.name.trim(), g.list, g.platform, g.format,
  typeof g.image === 'string' && g.image.startsWith('https://') && g.image.length <= 500 ? g.image : '');
