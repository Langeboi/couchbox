// Game metadata from IGDB (free with a Twitch developer account).
// Results and images are cached in userData so lookups happen once per game.
const fs = require('fs');
const path = require('path');

class Metadata {
  /** @param {string} dir userData folder @param {import('./store.cjs').JsonFile} cache */
  constructor(dir, cache) {
    this.mediaDir = path.join(dir, 'media');
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this.cache = cache;
    this.token = null;
    this.tokenExpires = 0;
    this.queue = Promise.resolve();
  }

  get(id) {
    return this.cache.data[id] || null;
  }

  async auth(igdb) {
    if (this.clientId === igdb.clientId && this.token && Date.now() < this.tokenExpires) return this.token;
    const url = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(igdb.clientId)}&client_secret=${encodeURIComponent(igdb.clientSecret)}&grant_type=client_credentials`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) throw new Error(`Twitch auth failed (${res.status})`);
    const json = await res.json();
    this.clientId = igdb.clientId;
    this.token = json.access_token;
    this.tokenExpires = Date.now() + (json.expires_in - 60) * 1000;
    return this.token;
  }

  async query(igdb, body) {
    const token = await this.auth(igdb);
    // The fallback search also counts towards IGDB's four requests per second.
    const wait = (this.nextQuery || 0) - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    this.nextQuery = Date.now() + 300;
    const res = await fetch('https://api.igdb.com/v4/games', {
      method: 'POST',
      headers: { 'Client-ID': igdb.clientId, Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
      body,
    });
    if (!res.ok) throw new Error(`IGDB query failed (${res.status})`);
    return res.json();
  }

  async download(url, file) {
    const res = await fetch(url);
    if (!res.ok) return null;
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return path.basename(file);
  }

  /**
   * Look a game up and cache the result. Calls are serialized so we stay
   * well under IGDB's 4 requests per second limit.
   */
  fetch(game, platformId, igdb, force = false) {
    if (!force && this.cache.data[game.id]) return Promise.resolve(this.cache.data[game.id]);
    const run = async () => {
      if (!igdb?.clientId || !igdb?.clientSecret) return null;
      const fields = 'fields name,summary,storyline,total_rating,total_rating_count,first_release_date,genres.name,cover.image_id,artworks.image_id,screenshots.image_id,involved_companies.company.name,involved_companies.developer,game_modes.name;';
      const q = game.name.replace(/"/g, '');
      let results = await this.query(igdb, `search "${q}"; ${fields} where platforms = (${platformId}); limit 5;`);
      if (!results.length) results = await this.query(igdb, `search "${q}"; ${fields} limit 5;`);
      const hit = results[0];
      if (!hit) {
        this.cache.data[game.id] = { found: false, fetchedAt: Date.now() };
        this.cache.save();
        return this.cache.data[game.id];
      }
      const meta = {
        found: true,
        igdbId: hit.id,
        title: hit.name,
        description: hit.summary || hit.storyline || '',
        rating: hit.total_rating ? Math.round(hit.total_rating) : null,
        ratingCount: hit.total_rating_count || 0,
        year: hit.first_release_date ? new Date(hit.first_release_date * 1000).getUTCFullYear() : null,
        genres: (hit.genres || []).map((g) => g.name),
        modes: (hit.game_modes || []).map((m) => m.name),
        developer: (hit.involved_companies || []).find((c) => c.developer)?.company?.name || null,
        cover: null,
        hero: null,
        fetchedAt: Date.now(),
      };
      if (hit.cover?.image_id) {
        meta.cover = await this.download(`https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${hit.cover.image_id}.jpg`, path.join(this.mediaDir, `${game.id}-cover.jpg`));
      }
      const heroId = hit.artworks?.[0]?.image_id || hit.screenshots?.[0]?.image_id;
      if (heroId) {
        const file = path.join(this.mediaDir, `${game.id}-hero.jpg`);
        const background = size => this.download(`https://images.igdb.com/igdb/image/upload/t_${size}/${heroId}.jpg`, file);
        meta.hero = await background('1080p_2x') || await background('1080p');
      }
      this.cache.data[game.id] = meta;
      this.cache.save();
      return meta;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

module.exports = { Metadata };
