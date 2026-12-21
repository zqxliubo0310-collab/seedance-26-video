// Storage: Upstash Redis over its REST API, no driver, no dependency.
//
// Why Redis and not Postgres: everything money-shaped here is a counter
// with a precondition — debit if the balance covers it, claim a free image
// if four separate limits all have room, credit an order exactly once.
// Redis runs a Lua script as one atomic step, so each of those is a single
// script that reads, decides and writes without another request slipping
// between the read and the write. Postgres could do it too, but it wants a
// driver, a schema and migrations, and this site has no build step and no
// package.json. Upstash also injects KV_REST_API_URL / KV_REST_API_TOKEN
// itself when it's added from the Vercel Marketplace, which is the fewest
// clicks of any option that can hold a ledger.
//
// The memory backend exists for tests and only for tests. It turns on when
// STORE_MEMORY=1, which production must never set: a serverless instance's
// memory dies on every cold start, and a ledger that forgets is worse than
// no ledger. Without Redis credentials and without that flag, available()
// is false and every public endpoint refuses.
//
// Keys (all prefixed sd26:):
//   user:<email>        JSON {email, pw, createdAt, tester?}
//   balance:<email>     integer credits
//   freeused:<email>    integer free images claimed
//   session:<hash>      email, 30d TTL. Only the hash is stored.
//   ledger:<email>      list of JSON entries, newest first
//   idem:<key>          "1" once an operation has happened
//   job:<ref>           JSON job record, 90d TTL
//   jobs:<email>        list of refs, newest first
//   order:<orderId>     JSON credited order
//   budget:<date>       micro-USD reserved+spent today (all generation)
//   freebudget:<date>   micro-USD of free images today
//   freeip:<hash>       free images claimed from this IP, 30d TTL
//   freedev:<hash>      free images claimed from this device, 30d TTL
//   rate:<email>:<min>  submissions this minute, 2min TTL
//   authrate:<hash>     failed sign-ins, 15min TTL
"use strict";

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const MEMORY = process.env.STORE_MEMORY === "1";

function available() { return MEMORY || Boolean(URL_ && TOKEN); }
function backend() { return MEMORY ? "memory" : (URL_ && TOKEN ? "redis" : "none"); }

async function redis(cmd) {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(10000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error("redis: " + (data.error || r.status));
  return data.result;
}

// ── Memory backend ─────────────────────────────────────────────────────────
// Same operations, plain JS. Node runs each function to completion without
// awaiting inside a critical section, so the atomicity the Lua scripts buy
// in Redis comes free here as long as nothing below awaits mid-operation.
const mem = { kv: new Map(), lists: new Map(), ttl: new Map() };
function mget(k) {
  const t = mem.ttl.get(k);
  if (t && t < Date.now()) { mem.kv.delete(k); mem.ttl.delete(k); return null; }
  return mem.kv.has(k) ? mem.kv.get(k) : null;
}
function mset(k, v, ex) { mem.kv.set(k, v); if (ex) mem.ttl.set(k, Date.now() + ex * 1000); }
function mnum(k) { return Number(mget(k) || 0); }
function mpush(k, v) { if (!mem.lists.has(k)) mem.lists.set(k, []); mem.lists.get(k).unshift(v); }

const P = "sd26:";

// ── Plain reads and writes ─────────────────────────────────────────────────
async function getJSON(key) {
  const v = MEMORY ? mget(P + key) : await redis(["GET", P + key]);
  if (v == null) return null;
  try { return JSON.parse(v); } catch { return null; }
}
async function setJSON(key, value, exSeconds) {
  const s = JSON.stringify(value);
  if (MEMORY) { mset(P + key, s, exSeconds); return; }
  await redis(exSeconds ? ["SET", P + key, s, "EX", exSeconds] : ["SET", P + key, s]);
}
// Create only. Returns false when the key already exists — that's how two
// simultaneous sign-ups with one email can't both win.
async function setJSONNX(key, value) {
  const s = JSON.stringify(value);
  if (MEMORY) { if (mget(P + key) != null) return false; mset(P + key, s); return true; }
  return (await redis(["SET", P + key, s, "NX"])) === "OK";
}
async function del(key) {
  if (MEMORY) { mem.kv.delete(P + key); return; }
  await redis(["DEL", P + key]);
}
async function getInt(key) {
  return MEMORY ? mnum(P + key) : Number((await redis(["GET", P + key])) || 0);
}
async function listRange(key, n) {
  const rows = MEMORY ? (mem.lists.get(P + key) || []).slice(0, n)
    : (await redis(["LRANGE", P + key, 0, n - 1])) || [];
  return rows;
}
async function pushList(key, value, cap) {
  if (MEMORY) { mpush(P + key, value); if (cap) mem.lists.get(P + key).length = Math.min(mem.lists.get(P + key).length, cap); return; }
  await redis(["LPUSH", P + key, value]);
  if (cap) await redis(["LTRIM", P + key, 0, cap - 1]);
}

// ── Atomic money operations ────────────────────────────────────────────────
// Each returns a small array whose first element is a status word, so the
// caller never has to guess why something was refused.

const LUA_DEBIT = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'duplicate', tonumber(redis.call('GET', KEYS[1]) or '0')} end
local rate = tonumber(redis.call('GET', KEYS[5]) or '0')
if rate >= tonumber(ARGV[5]) then return {'rate', rate} end
local budget = tonumber(redis.call('GET', KEYS[4]) or '0')
if budget + tonumber(ARGV[3]) > tonumber(ARGV[4]) then return {'budget', budget} end
local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
if bal < tonumber(ARGV[1]) then return {'short', bal} end
bal = redis.call('DECRBY', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[1], 'EX', 7776000)
redis.call('INCRBY', KEYS[4], ARGV[3]); redis.call('EXPIRE', KEYS[4], 172800)
redis.call('INCR', KEYS[5]); redis.call('EXPIRE', KEYS[5], 120)
redis.call('LPUSH', KEYS[3], ARGV[2]); redis.call('LTRIM', KEYS[3], 0, 499)
return {'ok', bal}`;

// Debit credits, reserve the provider cost against today's ceiling and
// count the rate limit, all or nothing. Checking the budget in one call
// and debiting in another is how two instances overshoot a ceiling.
// costMicro is the estimated provider cost; budgetMicro is the day's cap.
async function debit({ email, credits, ref, entry, date, costMicro, budgetMicro, minute, rateMax }) {
  const keys = [`balance:${email}`, `idem:debit:${ref}`, `ledger:${email}`, `budget:${date}`, `rate:${email}:${minute}`];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_DEBIT, keys.length, ...keys.map(k => P + k),
      credits, JSON.stringify(entry), costMicro, budgetMicro, rateMax]);
    return { status: r[0], balance: Number(r[1]) };
  }
  const [b, i, l, bud, rate] = keys.map(k => P + k);
  if (mget(i) != null) return { status: "duplicate", balance: mnum(b) };
  if (mnum(rate) >= rateMax) return { status: "rate", balance: mnum(rate) };
  if (mnum(bud) + costMicro > budgetMicro) return { status: "budget", balance: mnum(bud) };
  if (mnum(b) < credits) return { status: "short", balance: mnum(b) };
  mset(b, String(mnum(b) - credits)); mset(i, String(credits), 7776000);
  mset(bud, String(mnum(bud) + costMicro), 172800); mset(rate, String(mnum(rate) + 1), 120);
  mpush(l, JSON.stringify(entry));
  return { status: "ok", balance: mnum(b) };
}

const LUA_REFUND = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'duplicate', tonumber(redis.call('GET', KEYS[1]) or '0')} end
local debited = redis.call('GET', KEYS[3])
if not debited then return {'nothing', tonumber(redis.call('GET', KEYS[1]) or '0')} end
redis.call('SET', KEYS[2], '1', 'EX', 7776000)
local bal = redis.call('INCRBY', KEYS[1], tonumber(debited))
if tonumber(ARGV[2]) > 0 then redis.call('DECRBY', KEYS[4], ARGV[2]) end
redis.call('LPUSH', KEYS[5], ARGV[1]); redis.call('LTRIM', KEYS[5], 0, 499)
return {'ok', bal}`;

// Give a job's credits back exactly once, and release its budget
// reservation. The amount comes from the debit marker, not the caller, so
// a bug upstream can't refund more than was taken. APIMart refunds failed
// jobs in full, which is why releasing the reservation is honest.
async function refundJob({ email, ref, entry, date, costMicro }) {
  const keys = [`balance:${email}`, `idem:refund:${ref}`, `idem:debit:${ref}`, `budget:${date}`, `ledger:${email}`];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_REFUND, keys.length, ...keys.map(k => P + k), JSON.stringify(entry), costMicro || 0]);
    return { status: r[0], balance: Number(r[1]) };
  }
  const [b, i, d, bud, l] = keys.map(k => P + k);
  if (mget(i) != null) return { status: "duplicate", balance: mnum(b) };
  if (mget(d) == null) return { status: "nothing", balance: mnum(b) };
  mset(i, "1", 7776000); mset(b, String(mnum(b) + Number(mget(d))));
  if (costMicro > 0) mset(bud, String(mnum(bud) - costMicro), 172800);
  mpush(l, JSON.stringify(entry));
  return { status: "ok", balance: mnum(b) };
}

const LUA_CREDIT_ORDER = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'duplicate', tonumber(redis.call('GET', KEYS[1]) or '0')} end
redis.call('SET', KEYS[2], ARGV[3])
redis.call('SET', KEYS[4], ARGV[3])
local bal = redis.call('INCRBY', KEYS[1], ARGV[1])
redis.call('LPUSH', KEYS[3], ARGV[2]); redis.call('LTRIM', KEYS[3], 0, 499)
return {'ok', bal}`;

// Credit a paid order once. Waffo retries deliveries, so the order id is
// the idempotency key and a second delivery changes nothing. The balance
// key is created even when no account exists yet: somebody who pays first
// and signs up afterwards finds their credits waiting.
async function creditOrder({ email, credits, orderId, entry, order }) {
  const keys = [`balance:${email}`, `idem:order:${orderId}`, `ledger:${email}`, `order:${orderId}`];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_CREDIT_ORDER, keys.length, ...keys.map(k => P + k),
      credits, JSON.stringify(entry), JSON.stringify(order)]);
    return { status: r[0], balance: Number(r[1]) };
  }
  const [b, i, l, o] = keys.map(k => P + k);
  if (mget(i) != null) return { status: "duplicate", balance: mnum(b) };
  mset(i, JSON.stringify(order)); mset(o, JSON.stringify(order));
  mset(b, String(mnum(b) + credits)); mpush(l, JSON.stringify(entry));
  return { status: "ok", balance: mnum(b) };
}

const LUA_CLAWBACK = `
if redis.call('EXISTS', KEYS[2]) == 1 then return {'duplicate', tonumber(redis.call('GET', KEYS[1]) or '0'), 0} end
local order = redis.call('GET', KEYS[4])
if not order then return {'unknown', tonumber(redis.call('GET', KEYS[1]) or '0'), 0} end
redis.call('SET', KEYS[2], '1')
local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
local take = math.min(bal, tonumber(ARGV[1]))
bal = redis.call('DECRBY', KEYS[1], take)
redis.call('LPUSH', KEYS[3], ARGV[2]); redis.call('LTRIM', KEYS[3], 0, 499)
return {'ok', bal, take}`;

// A cash refund takes back the pack's credits, but never below zero: if
// somebody already spent part of it we claw back what's left and report
// the shortfall rather than inventing a negative balance they'd never
// climb out of. Terms only promise refunds on unused packs, so a shortfall
// means a manual look, not a silent debt.
async function clawbackOrder({ email, credits, orderId, entry }) {
  const keys = [`balance:${email}`, `idem:refundorder:${orderId}`, `ledger:${email}`, `order:${orderId}`];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_CLAWBACK, keys.length, ...keys.map(k => P + k), credits, JSON.stringify(entry)]);
    return { status: r[0], balance: Number(r[1]), taken: Number(r[2]) };
  }
  const [b, i, l, o] = keys.map(k => P + k);
  if (mget(i) != null) return { status: "duplicate", balance: mnum(b), taken: 0 };
  if (mget(o) == null) return { status: "unknown", balance: mnum(b), taken: 0 };
  mset(i, "1");
  const take = Math.min(mnum(b), credits);
  mset(b, String(mnum(b) - take)); mpush(l, JSON.stringify(entry));
  return { status: "ok", balance: mnum(b), taken: take };
}

const LUA_FREE = `
if redis.call('EXISTS', KEYS[6]) == 1 then return {'duplicate', tonumber(redis.call('GET', KEYS[1]) or '0')} end
local rate = tonumber(redis.call('GET', KEYS[5]) or '0')
if rate >= tonumber(ARGV[6]) then return {'rate', rate} end
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return {'exhausted', used} end
if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[2]) then return {'device', used} end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[3]) then return {'ip', used} end
local spent = tonumber(redis.call('GET', KEYS[4]) or '0')
if spent + tonumber(ARGV[4]) > tonumber(ARGV[5]) then return {'budget', used} end
used = redis.call('INCR', KEYS[1])
redis.call('INCR', KEYS[2]); redis.call('EXPIRE', KEYS[2], 2592000)
redis.call('INCR', KEYS[3]); redis.call('EXPIRE', KEYS[3], 2592000)
redis.call('INCRBY', KEYS[4], ARGV[4]); redis.call('EXPIRE', KEYS[4], 172800)
redis.call('INCR', KEYS[5]); redis.call('EXPIRE', KEYS[5], 120)
redis.call('SET', KEYS[6], '1', 'EX', 7776000)
return {'ok', used}`;

// Claim one free image before submitting anything. Four limits have to
// agree: this account, this device, this IP, and the day's dollar ceiling
// for free images. The dollar ceiling is the one that actually bounds the
// loss — the other three just make farming tedious, and anyone determined
// can rotate all of them. IP gets a looser cap than device because whole
// campuses and mobile carriers share one address.
async function claimFreeImage({ email, ref, deviceHash, ipHash, date, minute, costMicro, budgetMicro, rateMax, freeMax }) {
  const keys = [`freeused:${email}`, `freedev:${deviceHash}`, `freeip:${ipHash}`, `freebudget:${date}`, `rate:${email}:${minute}`, `idem:free:${ref}`];
  const args = [freeMax, freeMax, freeMax * 4, costMicro, budgetMicro, rateMax];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_FREE, keys.length, ...keys.map(k => P + k), ...args]);
    return { status: r[0], used: Number(r[1]) };
  }
  const [u, d, ip, bud, rate, i] = keys.map(k => P + k);
  if (mget(i) != null) return { status: "duplicate", used: mnum(u) };
  if (mnum(rate) >= rateMax) return { status: "rate", used: mnum(rate) };
  if (mnum(u) >= freeMax) return { status: "exhausted", used: mnum(u) };
  if (mnum(d) >= freeMax) return { status: "device", used: mnum(u) };
  if (mnum(ip) >= freeMax * 4) return { status: "ip", used: mnum(u) };
  if (mnum(bud) + costMicro > budgetMicro) return { status: "budget", used: mnum(u) };
  mset(u, String(mnum(u) + 1)); mset(d, String(mnum(d) + 1), 2592000);
  mset(ip, String(mnum(ip) + 1), 2592000); mset(bud, String(mnum(bud) + costMicro), 172800);
  mset(rate, String(mnum(rate) + 1), 120); mset(i, "1", 7776000);
  return { status: "ok", used: mnum(u) };
}

const LUA_UNCLAIM = `
if redis.call('EXISTS', KEYS[6]) == 1 then return {'duplicate'} end
if redis.call('EXISTS', KEYS[5]) == 0 then return {'nothing'} end
redis.call('SET', KEYS[6], '1', 'EX', 7776000)
redis.call('DECR', KEYS[1]); redis.call('DECR', KEYS[2]); redis.call('DECR', KEYS[3])
redis.call('DECRBY', KEYS[4], ARGV[1])
return {'ok'}`;

// A free image that failed upstream shouldn't cost somebody their free one.
// APIMart doesn't charge us for it either, so giving it back is free.
async function unclaimFreeImage({ email, ref, deviceHash, ipHash, date, costMicro }) {
  const keys = [`freeused:${email}`, `freedev:${deviceHash}`, `freeip:${ipHash}`, `freebudget:${date}`, `idem:free:${ref}`, `idem:unfree:${ref}`];
  if (!MEMORY) {
    const r = await redis(["EVAL", LUA_UNCLAIM, keys.length, ...keys.map(k => P + k), costMicro]);
    return { status: r[0] };
  }
  const [u, d, ip, bud, i, un] = keys.map(k => P + k);
  if (mget(un) != null) return { status: "duplicate" };
  if (mget(i) == null) return { status: "nothing" };
  mset(un, "1", 7776000);
  mset(u, String(mnum(u) - 1)); mset(d, String(mnum(d) - 1), 2592000);
  mset(ip, String(mnum(ip) - 1), 2592000); mset(bud, String(mnum(bud) - costMicro), 172800);
  return { status: "ok" };
}

// Budget only, for paid images and anything else that spends provider
// money without a credit debit of its own. (Paid images debit credits, so
// today this is the owner path's ceiling when a store exists.)
async function reserveBudget({ date, costMicro, budgetMicro }) {
  const script = `local s = tonumber(redis.call('GET', KEYS[1]) or '0')
if s + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return {'budget', s} end
s = redis.call('INCRBY', KEYS[1], ARGV[1]); redis.call('EXPIRE', KEYS[1], 172800)
return {'ok', s}`;
  if (!MEMORY) {
    const r = await redis(["EVAL", script, 1, P + `budget:${date}`, costMicro, budgetMicro]);
    return { status: r[0], spent: Number(r[1]) };
  }
  const k = P + `budget:${date}`;
  if (mnum(k) + costMicro > budgetMicro) return { status: "budget", spent: mnum(k) };
  mset(k, String(mnum(k) + costMicro), 172800);
  return { status: "ok", spent: mnum(k) };
}

// Failed sign-ins per email+IP. Returns the count after incrementing, or
// the current count when peek is true.
async function authFailures(hash, increment) {
  const k = P + `authrate:${hash}`;
  if (MEMORY) {
    if (increment) mset(k, String(mnum(k) + 1), 900);
    return mnum(k);
  }
  if (!increment) return Number((await redis(["GET", k])) || 0);
  const n = await redis(["INCR", k]);
  await redis(["EXPIRE", k, 900]);
  return Number(n);
}

module.exports = { available, backend, getJSON, setJSON, setJSONNX, del, getInt,
  listRange, pushList, debit, refundJob, creditOrder, clawbackOrder,
  claimFreeImage, unclaimFreeImage, reserveBudget, authFailures, _mem: mem };
