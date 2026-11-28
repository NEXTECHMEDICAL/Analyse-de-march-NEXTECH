const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function clean(value) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function firstNumber(value) {
  if (value == null) return null;
  const match = String(value).replace(/\u00a0/g, " ").match(/(\d{1,6}(?:[.,]\d{1,2})?)/);
  return match ? Number(match[1].replace(",", ".")) : null;
}

function packFromText(value) {
  const text = clean(value);
  const patterns = [
    /(?:bo[iî]te|sachet|lot|pack|conditionnement|carton)\s*(?:de|d[’']|x)?\s*(\d{1,5})\s*(?:pi[eè]ces?|unit[eé]s?|compresses?|seringues?|aiguilles?|gants?|lingettes?|protections?)?/i,
    /(\d{1,5})\s*(?:pi[eè]ces?|unit[eé]s?|compresses?|seringues?|aiguilles?|gants?|lingettes?|protections?)\b/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

function meta(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, "i")
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return clean(match[1]);
  }
  return "";
}

function findProductJson(value) {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findProductJson(item);
      if (found) return found;
    }
    return null;
  }
  const type = value["@type"];
  if (type === "Product" || (Array.isArray(type) && type.includes("Product"))) return value;
  if (value["@graph"]) return findProductJson(value["@graph"]);
  return null;
}

function parseOffer(html, url) {
  let product = null;
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      product = findProductJson(JSON.parse(match[1]));
      if (product) break;
    } catch {}
  }
  const offerData = Array.isArray(product?.offers) ? product.offers[0] : product?.offers || {};
  const title = clean(product?.name || meta(html, "og:title") || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""));
  const description = clean(product?.description || meta(html, "og:description") || meta(html, "description"));
  let price = firstNumber(offerData?.price ?? offerData?.lowPrice ?? meta(html, "product:price:amount"));
  if (!price) {
    const visiblePrice = html.match(/(?:prix|price)[^<>]{0,80}?([0-9]{1,6}(?:[.,][0-9]{1,2})?)\s*(?:€|EUR)/i) || html.match(/([0-9]{1,6}(?:[.,][0-9]{1,2})?)\s*(?:€|EUR)/i);
    price = firstNumber(visiblePrice?.[1]);
  }
  const pack = packFromText(`${title} ${description}`);
  const availabilityRaw = clean(offerData?.availability || meta(html, "product:availability"));
  const availability = /instock|en stock/i.test(availabilityRaw) ? "En stock" : /outofstock|rupture|indisponible/i.test(availabilityRaw) ? "Indisponible" : "À vérifier";
  const hostname = new URL(url).hostname.replace(/^www\./, "");
  const seller = clean(offerData?.seller?.name || product?.brand?.name || hostname);
  return {
    seller,
    price,
    url,
    title: title || "Titre à vérifier",
    description: [description || "Description à vérifier", `Disponibilité : ${availability}`].join(" · "),
    manualPack: pack,
    unitPrice: price && pack ? price / pack : null,
    availability,
    historicType: price && pack ? "Analyse automatique" : "À vérifier",
    custom: true,
    verifiedAt: new Date().toISOString()
  };
}

function safeUrl(input) {
  const url = new URL(input);
  if (!/^https?:$/.test(url.protocol)) throw new Error("Lien HTTP(S) requis");
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host === "0.0.0.0" || host === "::1" || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) throw new Error("Adresse privée interdite");
  return url;
}

export class Collaboration {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async state() {
    return (await this.ctx.storage.get("state")) || { version: 0, deletedSkus: [], customOffers: {}, urlOverrides: {}, updatedAt: null };
  }

  async save(state) {
    state.version = Number(state.version || 0) + 1;
    state.updatedAt = new Date().toISOString();
    await this.ctx.storage.put("state", state);
    const message = JSON.stringify({ type: "state", state });
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(message); } catch {}
    }
    return state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/live" && request.headers.get("upgrade") === "websocket") {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ type: "state", state: await this.state() }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === "/state" && request.method === "GET") return json(await this.state());
    const state = await this.state();
    if (url.pathname === "/offer" && request.method === "POST") {
      const body = await request.json();
      const sku = clean(body.sku);
      if (!sku || !body.offer) return json({ error: "Données incomplètes" }, 400);
      const offer = { ...body.offer, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      state.customOffers[sku] ||= [];
      state.customOffers[sku].push(offer);
      await this.save(state);
      return json({ offer, state }, 201);
    }
    if (url.pathname === "/link" && request.method === "PATCH") {
      const body = await request.json();
      state.urlOverrides[`${clean(body.sku)}:${clean(body.seller)}`] = clean(body.url);
      return json(await this.save(state));
    }
    const productMatch = url.pathname.match(/^\/product\/(.+)$/);
    if (productMatch && request.method === "DELETE") {
      const sku = decodeURIComponent(productMatch[1]);
      if (!state.deletedSkus.includes(sku)) state.deletedSkus.push(sku);
      return json(await this.save(state));
    }
    const offerMatch = url.pathname.match(/^\/offer\/([^/]+)\/([^/]+)$/);
    if (offerMatch && request.method === "DELETE") {
      const sku = decodeURIComponent(offerMatch[1]);
      const id = decodeURIComponent(offerMatch[2]);
      state.customOffers[sku] = (state.customOffers[sku] || []).filter(item => item.id !== id);
      return json(await this.save(state));
    }
    return json({ error: "Route inconnue" }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const room = env.COLLABORATION.get(env.COLLABORATION.idFromName("nextech-market-analysis"));
    if (url.pathname === "/api/live") return room.fetch(new Request("https://room/live", request));
    if (url.pathname === "/api/state") return room.fetch(new Request("https://room/state", request));
    if (url.pathname.startsWith("/api/products/") && request.method === "DELETE") {
      const sku = url.pathname.slice("/api/products/".length);
      return room.fetch(new Request(`https://room/product/${sku}`, request));
    }
    if (url.pathname.startsWith("/api/offers/") && request.method === "DELETE") {
      const path = url.pathname.slice("/api/offers/".length);
      return room.fetch(new Request(`https://room/offer/${path}`, request));
    }
    if (url.pathname === "/api/links" && request.method === "PATCH") return room.fetch(new Request("https://room/link", request));
    if (url.pathname === "/api/offers/analyze" && request.method === "POST") {
      let submittedUrl = "";
      try {
        const body = await request.json();
        submittedUrl = body.url;
        const target = safeUrl(body.url);
        const response = await fetch(target, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (compatible; NextechMarketAnalysis/1.0)", "accept-language": "fr-FR,fr;q=0.9" } });
        if (!response.ok) throw new Error(`Fiche inaccessible (HTTP ${response.status})`);
        const html = (await response.text()).slice(0, 2_000_000);
        const offer = parseOffer(html, response.url);
        return room.fetch(new Request("https://room/offer", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ sku: body.sku, offer }) }));
      } catch (error) {
        return json({ error: error.message || "Analyse impossible", offer: { url: submittedUrl, price: null, manualPack: null, description: "Fiche inaccessible ou informations à vérifier", historicType: "À vérifier" } }, 422);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
