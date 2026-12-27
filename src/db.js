'use strict';
/**
 * Warstwa danych KOPciuszek UK.
 * Produkcja: Supabase (PostgreSQL) przez REST API — zmienne SUPABASE_URL
 * i SUPABASE_SERVICE_ROLE_KEY. Klucz service-role zostaje TYLKO na serwerze.
 * Lokalnie/testy: SQLite (wbudowany w Node.js 22+, zero zależności).
 * Obie implementacje mają ten sam interfejs: insert/get/find/all/update/remove.
 */

const TABLES = {
  users: ['id','email','password_hash','username','city','bio','role','created_at','stripe_account_id','stripe_charges_enabled','stripe_payouts_enabled','deleted_at'],
  listings: ['id','seller_id','seller_name','title','category','condition','brand','size','price_pence','city','description','delivery','status','is_demo','created_at','sale_type','auction_ends_at'],
  bids: ['id','listing_id','bidder_id','bidder_name','amount_pence','created_at'],
  listing_images: ['id','listing_id','mime_type','data_base64','position','created_at'],
  favourites: ['id','user_id','listing_id','created_at'],
  threads: ['id','listing_id','buyer_id','seller_id','created_at'],
  messages: ['id','thread_id','sender_id','body','created_at'],
  orders: ['id','listing_id','buyer_id','seller_id','price_pence','commission_pence','status','created_at','stripe_session_id','paid_at','payment_due_at','payout_type'],
  parcels: ['id','user_id','status','service_slug','service_name','collection_date','label_price_pence','markup_pence','total_pence','weight_kg','length_cm','width_cm','height_cm','value_pence','export_reason','sender_json','recipient_json','contents_json','stripe_session_id','paid_at','p2g_order_id','p2g_order_line_id','p2g_hash','label_url','tracking_stage','tracking_json','error_message','created_at','updated_at'],
  reports: ['id','reporter_id','target_type','target_id','target_user_id','listing_id','thread_id','reason','description','status','created_at','resolved_at'],
  blocks: ['id','blocker_id','blocked_id','created_at'],
};

function boolToInt(v) { return typeof v === 'boolean' ? (v ? 1 : 0) : v; }
function normalizeRow(table, row) {
  if (!row) return row;
  const out = { ...row };
  if (table === 'listings' && 'is_demo' in out) out.is_demo = !!out.is_demo;
  if (table === 'users') {
    if ('stripe_charges_enabled' in out) out.stripe_charges_enabled = !!out.stripe_charges_enabled;
    if ('stripe_payouts_enabled' in out) out.stripe_payouts_enabled = !!out.stripe_payouts_enabled;
  }
  return out;
}

class SqliteStore {
  constructor(path) {
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(path || ':memory:');
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    const colDef = (c) => {
      if (c === 'id') return 'id TEXT PRIMARY KEY';
      if (c === 'is_demo') return 'is_demo INTEGER NOT NULL DEFAULT 0';
      if (c === 'stripe_charges_enabled' || c === 'stripe_payouts_enabled') return `${c} INTEGER NOT NULL DEFAULT 0`;
      if (c === 'sale_type') return "sale_type TEXT NOT NULL DEFAULT 'kup_teraz'";
      if (c.endsWith('_pence')) return `${c} INTEGER NOT NULL DEFAULT 0`;
      if (c === 'position') return 'position INTEGER NOT NULL DEFAULT 0';
      return `${c} TEXT`;
    };
    for (const [table, cols] of Object.entries(TABLES)) {
      const defs = cols.map(colDef).join(', ');
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${defs})`);
      // Istniejący lokalny plik SQLite: dopisz brakujące kolumny (np. aukcyjne).
      const existing = new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
      for (const c of cols) {
        if (!existing.has(c) && c !== 'id') this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef(c)}`);
      }
    }
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users(email)');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_username_uq ON users(username)');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS favourites_uq ON favourites(user_id, listing_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS bids_listing_idx ON bids(listing_id, amount_pence DESC, created_at DESC)');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS blocks_uq ON blocks(blocker_id, blocked_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS reports_status_idx ON reports(status, created_at DESC)');
    this.kind = 'sqlite';
  }
  async insert(table, row) {
    const cols = TABLES[table].filter((c) => row[c] !== undefined);
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
    this.db.prepare(sql).run(...cols.map((c) => boolToInt(row[c])));
    return normalizeRow(table, row);
  }
  async get(table, id) {
    const row = this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    return normalizeRow(table, row || null);
  }
  async find(table, filters = {}) {
    const keys = Object.keys(filters);
    const where = keys.length ? ' WHERE ' + keys.map((k) => `${k} = ?`).join(' AND ') : '';
    const rows = this.db.prepare(`SELECT * FROM ${table}${where}`).all(...keys.map((k) => boolToInt(filters[k])));
    return rows.map((r) => normalizeRow(table, r));
  }
  async all(table) { return this.find(table, {}); }

  // Zapytanie z filtrami/wyborem kolumn/limitem — zamiast pobierania całej
  // tabeli (ważne zwłaszcza dla listing_images: bez data_base64 na liście).
  async query(table, { filters = {}, inFilters = {}, ltFilters = {}, select = null, order = null, limit = null, offset = null } = {}) {
    const cols = (select && select.length ? select : TABLES[table]).filter((c) => TABLES[table].includes(c));
    const where = []; const args = [];
    for (const [k, v] of Object.entries(filters)) {
      if (!TABLES[table].includes(k)) continue;
      where.push(`${k} = ?`); args.push(boolToInt(v));
    }
    for (const [k, vals] of Object.entries(inFilters)) {
      if (!TABLES[table].includes(k) || !Array.isArray(vals) || !vals.length) continue;
      where.push(`${k} IN (${vals.map(() => '?').join(',')})`); args.push(...vals.map(boolToInt));
    }
    for (const [k, v] of Object.entries(ltFilters)) {
      if (!TABLES[table].includes(k)) continue;
      where.push(`${k} < ?`); args.push(boolToInt(v));
    }
    let sql = `SELECT ${cols.join(',')} FROM ${table}`;
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    if (order && TABLES[table].includes(order.column)) {
      sql += ` ORDER BY ${order.column} ${order.ascending === false ? 'DESC' : 'ASC'}`;
    }
    if (Number.isInteger(limit) && limit > 0) { sql += ' LIMIT ?'; args.push(limit); }
    if (Number.isInteger(offset) && offset > 0) { sql += ' OFFSET ?'; args.push(offset); }
    return this.db.prepare(sql).all(...args).map((r) => normalizeRow(table, r));
  }
  async update(table, id, patch) {
    const keys = Object.keys(patch).filter((k) => TABLES[table].includes(k) && k !== 'id');
    if (!keys.length) return this.get(table, id);
    const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
    this.db.prepare(sql).run(...keys.map((k) => boolToInt(patch[k])), id);
    return this.get(table, id);
  }
  async remove(table, id) {
    this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  }
}

class SupabaseStore {
  constructor(url, serviceKey) {
    this.base = url.replace(/\/$/, '') + '/rest/v1';
    this.key = serviceKey;
    this.kind = 'supabase-postgres';
  }
  async req(method, path, body, extraHeaders = {}) {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        apikey: this.key,
        Authorization: `Bearer ${this.key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const err = new Error(`Supabase ${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  async insert(table, row) {
    const rows = await this.req('POST', `/${table}`, row);
    return normalizeRow(table, Array.isArray(rows) ? rows[0] : rows);
  }
  async get(table, id) {
    const rows = await this.req('GET', `/${table}?id=eq.${encodeURIComponent(id)}&select=*`);
    return normalizeRow(table, rows && rows[0] ? rows[0] : null);
  }
  async find(table, filters = {}) {
    const qs = Object.entries(filters)
      .map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`)
      .join('&');
    const rows = await this.req('GET', `/${table}?select=*${qs ? '&' + qs : ''}`);
    return (rows || []).map((r) => normalizeRow(table, r));
  }
  async all(table) { return this.find(table, {}); }

  async query(table, { filters = {}, inFilters = {}, ltFilters = {}, select = null, order = null, limit = null, offset = null } = {}) {
    const cols = (select && select.length ? select : TABLES[table]).filter((c) => TABLES[table].includes(c));
    const parts = [`select=${cols.join(',')}`];
    for (const [k, v] of Object.entries(filters)) {
      if (TABLES[table].includes(k)) parts.push(`${k}=eq.${encodeURIComponent(v)}`);
    }
    for (const [k, vals] of Object.entries(inFilters)) {
      if (TABLES[table].includes(k) && Array.isArray(vals) && vals.length) {
        parts.push(`${k}=in.(${vals.map((v) => encodeURIComponent(v)).join(',')})`);
      }
    }
    for (const [k, v] of Object.entries(ltFilters)) {
      if (TABLES[table].includes(k)) parts.push(`${k}=lt.${encodeURIComponent(v)}`);
    }
    if (order && TABLES[table].includes(order.column)) {
      parts.push(`order=${order.column}.${order.ascending === false ? 'desc' : 'asc'}`);
    }
    if (Number.isInteger(limit) && limit > 0) parts.push(`limit=${limit}`);
    if (Number.isInteger(offset) && offset > 0) parts.push(`offset=${offset}`);
    const rows = await this.req('GET', `/${table}?${parts.join('&')}`);
    return (rows || []).map((r) => normalizeRow(table, r));
  }
  async update(table, id, patch) {
    const rows = await this.req('PATCH', `/${table}?id=eq.${encodeURIComponent(id)}`, patch);
    return normalizeRow(table, Array.isArray(rows) ? rows[0] : rows);
  }
  async remove(table, id) {
    await this.req('DELETE', `/${table}?id=eq.${encodeURIComponent(id)}`);
  }
}

function createStore(env = process.env) {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return new SupabaseStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  }
  return new SqliteStore(env.SQLITE_PATH || './kopciuszek.db');
}

module.exports = { createStore, SqliteStore, SupabaseStore, TABLES };
