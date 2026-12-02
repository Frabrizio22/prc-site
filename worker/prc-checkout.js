// PRC checkout worker (Cloudflare Workers).
// POST /start  card order: totals, hosted card page from Verified Processing -> {url, order, total, calc}
// POST /order  Zelle order: records it and notifies you -> {order, total, calc}
// GET  /check?order=PRC-... -> {status, paid}
// POST /notify signed payment notice from Verified Processing
// Secrets: VP_KEY, MAIL_URL + MAIL_TOKEN (email, see mail-script.gs), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (optional). KV binding: ORDERS. Variable: SITE_ORIGIN.
const VP = "https://verifiedrx.supply/api/vp";
const SHIP = 9.99, FREE_OVER = 150, ZELLE_OFF = 0.10;
// Discount and affiliate codes. pct = percent off the product subtotal (gift cards excluded).
// aff = affiliate name for your order alerts. To add or change a code, edit this list and redeploy.
// Example: "SARAH10": { pct: 10, aff: "Sarah" },
const CODES = {
  // add real codes here
};
const lookup = (c) => { const k = String(c || "").trim().toUpperCase(); return k && Object.prototype.hasOwnProperty.call(CODES, k) ? { code: k, ...CODES[k] } : null; };
const PRICES = {"0":{"name":"R (GLP3), 20mg","price":67},"1":{"name":"T (GLP2), 30mg","price":48},"2":{"name":"KLOW, 80mg blend","price":70},"3":{"name":"BPC157 / TB500, 10mg / 10mg","price":55},"4":{"name":"GHK-Cu, 100mg","price":45},"5":{"name":"BPC 157, 10mg","price":45},"6":{"name":"MOTS-C, 10mg","price":47},"7":{"name":"Epithalon, 10mg","price":13.5},"8":{"name":"Epithalon, 50mg","price":66},"9":{"name":"SS-31, 10mg","price":37},"10":{"name":"Hospira Reconstitution Solution, 30ml, laboratory use","price":20},"11":{"name":"Adipotide, 5mg","price":32},"12":{"name":"AOD 9604, 5mg","price":20},"13":{"name":"ARA 290, 10mg","price":24},"14":{"name":"Cagrilintide, 5mg","price":25},"15":{"name":"Dermorphin, 5mg","price":22},"16":{"name":"DSIP, 5mg","price":31},"17":{"name":"GHRP 6, 5mg","price":21},"18":{"name":"5 Amino 1Q, 50mg","price":45},"19":{"name":"Cartalax, 20mg","price":42},"20":{"name":"CJC1295 No DAC, 5mg","price":42},"21":{"name":"CJC1295 / Ipamorelin No DAC, 10mg / 10mg","price":47},"22":{"name":"FOXO4 DRI, 10mg","price":67},"23":{"name":"GHK-Cu, 50mg","price":24},"24":{"name":"Glutathione, 1500mg","price":38},"25":{"name":"Humanin, 10mg","price":72},"26":{"name":"Ipamorelin, 5mg","price":18},"27":{"name":"KPV, 10mg","price":36},"28":{"name":"NAD, 1000mg","price":45},"29":{"name":"L-Carnitine, 600mg","price":26},"30":{"name":"Lipo C, LC120","price":25},"31":{"name":"Lipo C & Vitamin B, LC216","price":35},"32":{"name":"LL-37, 5mg","price":29},"33":{"name":"Melanotan 2, 10mg","price":20},"34":{"name":"MGF (Mechano Growth Factor), 2mg","price":40},"35":{"name":"Oxytocin, Size not listed","price":25},"36":{"name":"Oxytocin, 2mg","price":15},"37":{"name":"PE 22-28, 10mg","price":30},"38":{"name":"PT-141, 5mg","price":36},"39":{"name":"Dial Measure Reusable Pen, Accessory","price":20},"40":{"name":"S (GLP1), 10mg","price":35},"41":{"name":"Semax / Selank, 10mg / 10mg","price":57},"42":{"name":"Semax / Selank Blend, 10mg / 10mg","price":45},"43":{"name":"Semax, 5mg","price":31},"44":{"name":"Selank, 5mg","price":36},"45":{"name":"Selank, 10mg","price":48},"46":{"name":"Sermorelin, Size not listed","price":37},"47":{"name":"Sermorelin, 5mg","price":38},"48":{"name":"Sermorelin, 10mg","price":47},"49":{"name":"SNAP-8, 10mg","price":21},"50":{"name":"Sleep Blend, Blend","price":42},"51":{"name":"Super Amino Blend, Blend","price":42},"52":{"name":"TB500, 10mg","price":38},"53":{"name":"Thymalin, 10mg","price":37},"54":{"name":"Thymosin Alpha-1, 10mg","price":36},"55":{"name":"Tesamorelin, 10mg","price":52}};

const json = (o, s = 200, origin = "*") => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" } });
const vp = (body) => fetch(VP, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(r => r.json().then(j => ({ ok: r.ok, status: r.status, j })));
const r2 = (n) => Math.round(n * 100) / 100;

function price(items, pay, test, codeStr) {
  let sub = 0, giftSub = 0; const lines = [];
  for (const [k, qRaw] of Object.entries(items || {})) {
    const q = Math.floor(Number(qRaw));
    if (!(q >= 1 && q <= 99)) throw new Error("bad quantity");
    let p, name;
    if (k[0] === "g") { p = Number(k.slice(1)); name = "PRC eGift Card"; if (!Number.isInteger(p) || p < 10 || p > 500) throw new Error("bad gift card"); }
    else if (k === "test" && test) { p = 1; name = "Test item"; }
    else if (PRICES[k]) { p = PRICES[k].price; name = PRICES[k].name; }
    else throw new Error("unknown item");
    sub += p * q; if (k[0] === "g") giftSub += p * q; lines.push({ id: k, name, qty: q, price: p });
  }
  if (!lines.length) throw new Error("empty cart");
  sub = r2(sub);
  const ci = lookup(codeStr);
  const cdisc = ci ? r2((sub - giftSub) * ci.pct / 100) : 0;
  const disc = pay === "zelle" ? r2((sub - cdisc) * ZELLE_OFF) : 0;
  const after = r2(sub - cdisc - disc);
  const ship = (test && items.test) || after > FREE_OVER ? 0 : SHIP;
  return { lines, code: ci ? ci.code : null, aff: ci ? ci.aff || null : null, calc: { sub, ccode: ci ? ci.code : null, cdisc, disc, ship, total: r2(after + ship) } };
}

// Email goes out through a small Google Apps Script (see worker/mail-script.gs) so it sends from prcpeptides@gmail.com.
async function sendMail(env, m) {
  if (!env.MAIL_URL) return;
  try { await fetch(env.MAIL_URL, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ token: env.MAIL_TOKEN, ...m }) }); } catch (_) {}
}
const ZELLE_TO = "619-587-1812";
let BASE = "";
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const usd = (n) => "$" + Number(n).toFixed(2);
function customerEmail(o, kind) {
  const first = esc((o.customer.name || "").split(" ")[0] || "there");
  const rows = o.lines.map((l) => `<tr><td style="padding:6px 0">${esc(l.name)} &times; ${l.qty}</td><td align="right" style="padding:6px 0">${usd(l.price * l.qty)}</td></tr>`).join("");
  const c = o.calc;
  const tot = `<tr><td style="padding:3px 0;color:#555">Subtotal</td><td align="right">${usd(c.sub)}</td></tr>` +
    (c.cdisc ? `<tr><td style="padding:3px 0;color:#555">Code ${esc(c.ccode)}</td><td align="right">&minus;${usd(c.cdisc)}</td></tr>` : "") +
    (c.disc ? `<tr><td style="padding:3px 0;color:#555">Zelle discount (10%)</td><td align="right">&minus;${usd(c.disc)}</td></tr>` : "") +
    `<tr><td style="padding:3px 0;color:#555">Shipping</td><td align="right">${c.ship ? usd(c.ship) : "Free"}</td></tr>` +
    `<tr><td style="padding:8px 0;border-top:1px solid #ddd"><b>Total</b></td><td align="right" style="border-top:1px solid #ddd"><b>${usd(c.total)}</b></td></tr>`;
  let head, intro, subject;
  if (kind === "zelle") {
    subject = "We got your order " + o.number;
    head = "Order received";
    intro = `<p>Thanks for your order. To finish, send your Zelle payment:</p><ol style="padding-left:20px;line-height:1.7"><li>Open your bank app and choose Zelle.</li><li>Send to <b>${ZELLE_TO}</b>. Check the name before you send.</li><li>Enter the exact total: <b>${usd(c.total)}</b>.</li><li>In the memo, enter only the order number: <b>${esc(o.number)}</b>. Please don't add product names or other notes.</li></ol><p>We'll email you again when your payment is confirmed. Zelle payments can't be canceled, so please send once.</p>`;
  } else {
    subject = "Payment received for order " + o.number;
    head = "Payment received";
    intro = `<p>Thanks, your card payment went through. We'll email you again when your order ships.</p>`;
  }
  const ad = o.customer;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;color:#1f2430;font-size:15px"><div style="background:#2f3f8f;color:#fff;padding:18px 22px;font-size:18px"><b>Peptide Resource Center</b></div><div style="padding:22px"><h2 style="margin:0 0 6px">${head}</h2><p style="margin:0 0 14px;color:#555">Order ${esc(o.number)}</p><p>Hi ${first},</p>${intro}<h3 style="margin:22px 0 6px">Order summary</h3><table width="100%" cellspacing="0" style="font-size:15px">${rows}${tot}</table><h3 style="margin:22px 0 6px">Shipping to</h3><p style="margin:0">${esc(ad.name)}<br>${esc(ad.street)}<br>${esc(ad.city)}, ${esc(ad.state)} ${esc(ad.zip)}</p><p style="margin-top:24px">Questions? Reply to this email.</p><p style="color:#777;font-size:12px">For research use only. Not for human or animal use.</p></div></div>`;
  return { to: ad.email, subject, html, replyTo: "prcpeptides@gmail.com", name: "Peptide Resource Center" };
}
async function mail(env, text, order, kind) {
  const num = (text.match(/PRC-[A-Z0-9]+/) || [""])[0];
  const link = num && env.MAIL_TOKEN ? "\n\nPrint packing slip:\n" + BASE + "/slip?order=" + num + "&k=" + env.MAIL_TOKEN : "";
  await sendMail(env, { to: env.NOTIFY_EMAIL || "prcpeptides@gmail.com", subject: text.split("\n").slice(0, 2).join(" | "), text: text + link, name: "PRC Orders" });
  if (order && kind) await sendMail(env, customerEmail(order, kind));
}
function slipHtml(o) {
  const c = o.calc, a = o.customer;
  const date = new Date(o.created || Date.now()).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Los_Angeles" });
  const rows = o.lines.map((l) => `<tr><td class="ck"></td><td>${esc(l.name)}</td><td class="r">${l.qty}</td><td class="r">${usd(l.price)}</td><td class="r">${usd(l.price * l.qty)}</td></tr>`).join("");
  const paid = o.status === "paid" ? "Paid by card" : o.method === "zelle" ? "Paid by Zelle" : "Payment pending";
  return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Packing slip ${esc(o.number)}</title><style>
body{font:14px/1.5 Arial,Helvetica,sans-serif;color:#1f2430;margin:0;padding:32px;max-width:720px}
h1{margin:0;font-size:22px;color:#2f3f8f} .top{display:flex;justify-content:space-between;border-bottom:3px solid #2f3f8f;padding-bottom:12px;margin-bottom:18px}
.r{text-align:right} table{width:100%;border-collapse:collapse;margin:14px 0} th{text-align:left;border-bottom:1px solid #999;padding:6px 4px;font-size:12px}
td{padding:7px 4px;border-bottom:1px solid #e3e3e3} th.r{text-align:right} .ck{width:22px}.ck:before{content:"";display:inline-block;width:13px;height:13px;border:1.5px solid #555}
.cols{display:flex;gap:40px;margin:10px 0 6px}.cols div{flex:1} .lab{font-size:11px;color:#777;margin-bottom:2px}
.tot td{border:0;padding:3px 4px}.fin{font-size:12px;color:#666;margin-top:26px} .btn{margin-bottom:20px}@media print{.btn{display:none}body{padding:0}}
</style><div class="btn"><button onclick="print()" style="font-size:15px;padding:8px 16px">Print</button></div>
<div class="top"><div><h1>Peptide Resource Center</h1><div>prcpeptides.com</div></div><div class="r"><b>Packing slip</b><br>Order ${esc(o.number)}<br>${esc(date)}</div></div>
<div class="cols"><div><div class="lab">SHIP TO</div>${esc(a.name)}<br>${esc(a.street)}<br>${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}</div><div><div class="lab">CONTACT</div>${esc(a.email)}<div class="lab" style="margin-top:8px">PAYMENT</div>${paid}</div></div>
<table><tr><th></th><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th></tr>${rows}</table>
<table class="tot" style="width:260px;margin-left:auto"><tr><td>Subtotal</td><td class="r">${usd(c.sub)}</td></tr>${c.cdisc ? `<tr><td>Code ${esc(c.ccode)}</td><td class="r">&minus;${usd(c.cdisc)}</td></tr>` : ""}${c.disc ? `<tr><td>Zelle discount (10%)</td><td class="r">&minus;${usd(c.disc)}</td></tr>` : ""}<tr><td>Shipping</td><td class="r">${c.ship ? usd(c.ship) : "Free"}</td></tr><tr><td><b>Total</b></td><td class="r"><b>${usd(c.total)}</b></td></tr></table>
<p class="fin">Thank you for your order. Questions? Email prcpeptides@gmail.com and include your order number.<br>For research use only. Not for human or animal use.</p>`;
}
async function tg(env, text, order, kind) {
  await mail(env, text, order, kind);
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try { await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }) }); } catch (_) {}
}
function summary(o, head) {
  const c = o.customer || {};
  return head + "\n" + o.number + "  $" + o.calc.total.toFixed(2) + "  (" + o.method + ")\n" +
    o.lines.map(l => l.qty + " x " + l.name).join("\n") + "\n" +
    "Subtotal $" + o.calc.sub.toFixed(2) + (o.calc.cdisc ? ", code " + o.calc.ccode + " -$" + o.calc.cdisc.toFixed(2) + (o.aff ? " (affiliate: " + o.aff + ")" : "") : "") + (o.calc.disc ? ", Zelle discount -$" + o.calc.disc.toFixed(2) : "") + ", shipping " + (o.calc.ship ? "$" + o.calc.ship.toFixed(2) : "free") + "\n\n" +
    c.name + "\n" + c.street + "\n" + c.city + ", " + c.state + " " + c.zip + "\n" + c.email;
}
function validCustomer(c) { return c && /^\S+@\S+\.\S+$/.test(c.email || "") && c.name && c.street && c.city && c.state && c.zip; }
const newNumber = () => "PRC-" + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 36 ** 2).toString(36).toUpperCase().padStart(2, "0");

async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const safeEq = (a, b) => a.length === b.length && [...a].reduce((x, c, i) => x | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

async function markPaid(env, o, info) {
  if (o.status === "paid") return o;
  o.status = "paid"; o.paid_at = info.paid_at || new Date().toISOString();
  await env.ORDERS.put(o.number, JSON.stringify(o));
  await tg(env, summary(o, "CARD PAYMENT RECEIVED. Pack and ship."), o, "paid");
  return o;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url); BASE = url.origin; const origin = env.SITE_ORIGIN || "*";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-max-age": "86400" } });

    if (url.pathname === "/start" && req.method === "POST") {
      let b; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, origin); }
      if (!validCustomer(b.customer)) return json({ error: "Missing contact or shipping details" }, 400, origin);
      const isTest = !!(env.MAIL_TOKEN && b.testKey && safeEq(String(b.testKey), String(env.MAIL_TOKEN)));
      let t; try { t = price(b.items, "card", isTest, b.code); } catch (e) { return json({ error: e.message }, 400, origin); }
      const number = newNumber(), c = b.customer;
      const r = await vp({ op: "plugin_start", key: env.VP_KEY, order: {
        number, amount: t.calc.total.toFixed(2), currency: "USD", email: c.email, name: c.name,
        address: { line1: c.street, city: c.city, state: c.state, postal_code: c.zip, country: "US" },
        description: ("Order " + number + " Peptide Resource Center").slice(0, 160),
        return_url: (env.SITE_ORIGIN || "") + "/#confirm", notify_url: new URL("/notify", req.url).toString() } });
      if (!r.ok || !r.j.url) return json({ error: r.j.error || "Card payments are unavailable right now. Please pay with Zelle." }, 502, origin);
      await env.ORDERS.put(number, JSON.stringify({ number, method: "card", payment: r.j.payment, code: t.code, aff: t.aff, calc: t.calc, lines: t.lines, customer: c, status: "pending", created: Date.now() }));
      return json({ url: r.j.url, order: number, total: t.calc.total, calc: t.calc }, 200, origin);
    }

    if (url.pathname === "/order" && req.method === "POST") {
      let b; try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, origin); }
      if (!validCustomer(b.customer)) return json({ error: "Missing contact or shipping details" }, 400, origin);
      let t; try { t = price(b.items, "zelle", false, b.code); } catch (e) { return json({ error: e.message }, 400, origin); }
      const number = newNumber(); const o = { number, method: "zelle", code: t.code, aff: t.aff, calc: t.calc, lines: t.lines, customer: b.customer, status: "awaiting_zelle", created: Date.now() };
      await env.ORDERS.put(number, JSON.stringify(o));
      await tg(env, summary(o, "NEW ZELLE ORDER. Waiting for payment. Look for the order number in the Zelle memo."), o, "zelle");
      return json({ order: number, total: t.calc.total, calc: t.calc }, 200, origin);
    }


    if (url.pathname === "/code" && req.method === "GET") {
      const ci = lookup(url.searchParams.get("code"));
      return ci ? json({ code: ci.code, pct: ci.pct }, 200, origin) : json({ error: "That code isn't valid." }, 404, origin);
    }

    if (url.pathname === "/slip" && req.method === "GET") {
      if (!env.MAIL_TOKEN || !safeEq(String(url.searchParams.get("k") || ""), String(env.MAIL_TOKEN))) return new Response("Not found", { status: 404 });
      const raw = await env.ORDERS.get(url.searchParams.get("order") || "");
      if (!raw) return new Response("Order not found", { status: 404 });
      return new Response(slipHtml(JSON.parse(raw)), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
    }

    if (url.pathname === "/check" && req.method === "GET") {
      const number = url.searchParams.get("order") || ""; const raw = await env.ORDERS.get(number);
      if (!raw) return json({ error: "Order not found" }, 404, origin);
      let o = JSON.parse(raw);
      if (o.method === "card" && o.status !== "paid") {
        const r = await vp({ op: "plugin_check", key: env.VP_KEY, payment: o.payment });
        if (r.ok && r.j.paid && Math.abs(Number(r.j.amount) - o.calc.total) < 0.005) o = await markPaid(env, o, r.j);
        else if (r.ok && r.j.status) o.status = r.j.status;
      }
      return json({ order: number, status: o.status, paid: o.status === "paid" }, 200, origin);
    }

    if (url.pathname === "/notify" && req.method === "POST") {
      let b; try { b = await req.json(); } catch { return new Response("bad", { status: 400 }); }
      const sig = await hmacHex(env.VP_KEY, [b.order, b.payment, b.amount, b.status, b.ts].join("|"));
      if (!safeEq(sig, String(b.sig || "")) || Math.abs(Date.now() / 1000 - Number(b.ts)) > 86400) return new Response("bad signature", { status: 400 });
      // The notice is only a nudge: confirm with plugin_check before marking paid.
      const raw = await env.ORDERS.get(b.order);
      if (raw) {
        const o = JSON.parse(raw); const r = await vp({ op: "plugin_check", key: env.VP_KEY, payment: o.payment });
        if (r.ok && r.j.paid && Math.abs(Number(r.j.amount) - o.calc.total) < 0.005) await markPaid(env, o, r.j);
      }
      return new Response("ok");
    }
    return new Response("Not found", { status: 404 });
  }
};
