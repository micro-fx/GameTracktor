export const PLATS = ['PC', 'PS5', 'PS4', 'Xbox', 'Switch'], FORMS = ['Physical', 'Digital'];
// Optional detail: the store for PC, the console generation for Switch.
export const EXTRAS = {PC: ['Steam', 'Xbox', 'GOG', 'Epic', 'Ubisoft', 'EA', 'Battle.net', 'Cracked', 'Other'], Switch: ['Switch 1', 'Switch 2']};

export const table = async db => {
  await db.prepare(`CREATE TABLE IF NOT EXISTS games (
  user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, list TEXT NOT NULL,
  platform TEXT NOT NULL, format TEXT NOT NULL, image TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user, id))`).run();
  // Databases made before this column existed get it added; existing games are kept.
  try { await db.prepare(`ALTER TABLE games ADD COLUMN extra TEXT NOT NULL DEFAULT ''`).run(); }
  catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  for (const column of [`status TEXT NOT NULL DEFAULT 'backlog'`, `genre TEXT NOT NULL DEFAULT ''`, `about TEXT NOT NULL DEFAULT ''`, `info TEXT NOT NULL DEFAULT ''`, `minutes INTEGER NOT NULL DEFAULT 0`, `edition TEXT NOT NULL DEFAULT ''`,
    // note: your own notes. typed: minutes you typed in yourself. last: when it was last played, in seconds.
    // nin: minutes played according to Nintendo. psn: according to PlayStation.
    `note TEXT NOT NULL DEFAULT ''`, `typed INTEGER NOT NULL DEFAULT 0`, `last INTEGER NOT NULL DEFAULT 0`, `nin INTEGER NOT NULL DEFAULT 0`, `psn INTEGER NOT NULL DEFAULT 0`]) {
    try { await db.prepare(`ALTER TABLE games ADD COLUMN ${column}`).run(); }
    catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
};
// The same ones as Playnite. backlog is shown as Plan to play.
export const STATUSES = ['playing', 'hold', 'backlog', 'unplayed', 'played', 'beaten', 'completed', 'abandoned'];
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
// Extra facts about a game, kept together as JSON.
const facts = i => {
  if (!i || typeof i !== 'object') return '';
  const list = v => Array.isArray(v) ? v.slice(0, 12).map(x => text(x, 40)).filter(Boolean) : [];
  const score = v => Number.isInteger(v) && v > 0 && v <= 100 ? v : 0;
  const int = v => Number.isInteger(v) && Math.abs(v) < 1e11 ? v : 0;
  const pic = v => typeof v === 'string' && v.startsWith('https://images.igdb.com/') && v.length <= 200;
  return JSON.stringify({igdb: int(i.igdb), released: int(i.released), date: text(i.date, 20), group: text(i.group, 40), solo: i.solo === true,
    source: text(i.source, 8), genres: list(i.genres), tags: list(i.tags), critics: score(i.critics),
    players: score(i.players), metacritic: score(i.metacritic), trailer: /^[\w-]{11}$/.test(i.trailer) ? i.trailer : '',
    full: i.full === true, wide: pic(i.wide) ? i.wide : '', shots: Array.isArray(i.shots) ? i.shots.filter(pic).slice(0, 6) : [], maker: text(i.maker, 80), publisher: text(i.publisher, 80),
    beat: Array.isArray(i.beat) && i.beat.length === 3 ? i.beat.map(v => minutes(v) || 0) : []});
};

export const minutes = v => Number.isInteger(v) && v >= 0 && v < 1e8 ? v : null;
export const moment = v => Number.isInteger(v) && v >= 0 && v < 1e11 ? v : null;

export const valid = g => !!g && typeof g.id === 'string' && /^[\w-]{1,40}$/.test(g.id)
  && typeof g.name === 'string' && g.name.trim() !== '' && g.name.length <= 120
  && PLATS.includes(g.platform) && FORMS.includes(g.format) && ['owned', 'wish', 'pass', 'plus'].includes(g.list);        // pass and plus: played with Game Pass or PS Plus, not owned

// Minutes played come from Playnite. An app or backup from before a column existed doesn't send it, so what was saved stays.
export const upsert = (db, user, g) => db.prepare(
  `INSERT OR REPLACE INTO games (user, id, name, list, platform, format, image, extra, status, genre, about, info, minutes, edition, note, typed, last, nin, psn)
   VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12, coalesce(?13, (SELECT minutes FROM games WHERE user = ?1 AND id = ?2), 0),
     coalesce(?14, (SELECT edition FROM games WHERE user = ?1 AND id = ?2), ''),
     coalesce(?15, (SELECT note FROM games WHERE user = ?1 AND id = ?2), ''), coalesce(?16, (SELECT typed FROM games WHERE user = ?1 AND id = ?2), 0),
     coalesce(?17, (SELECT last FROM games WHERE user = ?1 AND id = ?2), 0), coalesce(?18, (SELECT nin FROM games WHERE user = ?1 AND id = ?2), 0), coalesce(?19, (SELECT psn FROM games WHERE user = ?1 AND id = ?2), 0))`
).bind(user, g.id, g.name.trim(), g.list, g.platform, g.format,
  typeof g.image === 'string' && g.image.startsWith('https://') && g.image.length <= 500 ? g.image : '',
  EXTRAS[g.platform]?.includes(g.extra) ? g.extra : '',
  STATUSES.includes(g.status) ? g.status : 'backlog', text(g.genre, 60), text(g.about, 1200), facts(g.info), minutes(g.minutes),
  typeof g.edition === 'string' ? text(g.edition, 40).trim() : null,
  typeof g.note === 'string' ? text(g.note, 1000).trim() : null, minutes(g.typed), moment(g.last), minutes(g.nin), minutes(g.psn));
