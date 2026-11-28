(() => {
  const API = "/api";
  let shared = { version: 0, deletedSkus: [], customOffers: {}, urlOverrides: {}, updatedAt: null };
  let connected = false;

  const syncBadge = document.createElement("span");
  syncBadge.id = "syncBadge";
  syncBadge.className = "sync-badge sync-wait";
  syncBadge.textContent = "Synchronisation…";
  document.querySelector(".controls")?.prepend(syncBadge);

  const collaborativeStyle = document.createElement("style");
  collaborativeStyle.textContent = `
    .sync-badge{display:inline-flex;align-items:center;padding:8px 12px;border-radius:999px;font-weight:700;font-size:12px}.sync-ok{background:#dff5e8;color:#17623a}.sync-wait{background:#fff3cd;color:#7a5a00}.sync-error{background:#fde2e2;color:#9c2626}
    .delete-row,.delete-offer{border:1px solid #e5a5a5;background:#fff1f1;color:#a12222;border-radius:7px;padding:5px 8px;cursor:pointer;font-weight:700}.delete-row{margin-top:8px}.delete-offer{margin-left:7px;font-size:11px}
    .analysis-note{font-size:12px;color:#53758b;align-self:center}.busy{opacity:.65;pointer-events:none}
  `;
  document.head.appendChild(collaborativeStyle);

  function setBadge(kind, text) {
    syncBadge.className = `sync-badge sync-${kind}`;
    syncBadge.textContent = text;
  }

  async function api(path, options = {}) {
    const response = await fetch(`${API}${path}`, { ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Erreur HTTP ${response.status}`);
    return payload;
  }

  segmentRows = function () {
    const deleted = new Set(shared.deletedSkus || []);
    return rows.filter(r => r.segment === activeSegment && !deleted.has(String(r.sku)));
  };

  customOffers = function (r) {
    return shared.customOffers?.[String(r.sku)] || [];
  };

  storedUrl = function (r, o) {
    return shared.urlOverrides?.[`${r.sku}:${o.seller}`] || o.url;
  };

  addCompetitor = async function (sku) {
    const key = encodeURIComponent(sku);
    const url = fieldValue(`cu-${key}`);
    if (!/^https?:\/\//i.test(url)) return alert("Saisissez un lien direct commençant par http:// ou https://");
    const button = document.querySelector(`#cu-${CSS.escape(key)}`)?.closest(".competitor-form")?.querySelector("button");
    button?.classList.add("busy");
    if (button) button.textContent = "Lecture de la fiche…";
    try {
      await api("/offers/analyze", { method: "POST", body: JSON.stringify({ sku, url }) });
      document.getElementById(`cu-${key}`).value = "";
      setBadge("ok", "Synchronisé en temps réel");
    } catch (error) {
      alert(`${error.message}. Aucune donnée incertaine n’a été enregistrée.`);
    } finally {
      button?.classList.remove("busy");
      if (button) button.textContent = "Analyser le lien";
    }
  };

  editCompetitorUrl = async function (sku, seller, current) {
    const next = prompt(`Modifier le lien direct de ${seller}`, current);
    if (next === null) return;
    if (next && !/^https?:\/\//i.test(next)) return alert("Lien HTTP(S) requis.");
    await api("/links", { method: "PATCH", body: JSON.stringify({ sku, seller, url: next.trim() }) });
  };

  window.deleteAnalysisRow = async function (sku) {
    if (!confirm(`Supprimer la ligne d’analyse ${sku} pour tous les utilisateurs ?`)) return;
    await api(`/products/${encodeURIComponent(sku)}`, { method: "DELETE" });
  };

  window.deleteSharedOffer = async function (sku, id) {
    if (!confirm("Supprimer cette offre concurrente pour tous les utilisateurs ?")) return;
    await api(`/offers/${encodeURIComponent(sku)}/${encodeURIComponent(id)}`, { method: "DELETE" });
  };

  render = function () {
    const data = segmentRows(), q = document.getElementById("search").value.toLowerCase(), b = document.getElementById("brand").value, sellerFilter = document.getElementById("seller").value, st = document.getElementById("status").value, ms = document.getElementById("marginStatus").value;
    const found = data.filter(r => { const merchant = merchantOffers(r); return (!b || r.brand === b) && (!sellerFilter || merchant.some(o => o.seller === sellerFilter)) && (!st || (st === "offers" ? merchant.length > 0 : merchant.length === 0)) && (!ms || getMarginStatus(r) === ms) && (!q || [r.sku, r.brand, r.product, r.variant, ...merchant.map(o => o.seller)].join(" ").toLowerCase().includes(q)); });
    const withOffers = data.filter(r => merchantOffers(r).length).length, totalOffers = data.reduce((n, r) => n + merchantOffers(r).length, 0), sellerCount = new Set(data.flatMap(r => merchantOffers(r).map(o => o.seller))).size;
    document.getElementById("cards").innerHTML = `<div class="card"><strong>${data.length}</strong>Références ${esc(activeSegment.toLowerCase())}</div><div class="card"><strong>${withOffers}</strong>Avec vendeur repéré</div><div class="card"><strong>${totalOffers}</strong>Fiches concurrentes</div><div class="card"><strong>${sellerCount}</strong>Noms de vendeurs</div>`;
    document.getElementById("body").innerHTML = found.map(r => {
      const merchant = merchantOffers(r), position = pricePosition(r), main = `<tr class="product-main-row"><td>${esc(r.sku)}<br><button class="delete-row" type="button" onclick='deleteAnalysisRow(${JSON.stringify(String(r.sku))})'>Supprimer la ligne</button></td><td>${esc(r.brand) || "—"}</td><td class="product">${esc(r.product)}${r.variant ? `<div class="small muted">${esc(r.variant)}</div>` : ""}</td><td class="price">${euro(r.nextechPrice)}</td><td><span class="price-pill ${position.cls}">${position.text}</span></td><td class="price">${r.stock == null ? "—" : Number(r.stock).toLocaleString("fr-FR")}</td><td class="price">${euro(r.stockValue)}</td>${marginCells(r)}<td>${esc(r.pack) || "—"}</td><td><span class="competitor-count">${merchant.length} offre${merchant.length > 1 ? "s" : ""}</span></td></tr>`;
      const subs = merchant.length ? merchant.map(o => {
        const oq = offerPackQty(o, r), op = Number(o.price), unit = oq && Number.isFinite(op) ? op / oq : null, url = storedUrl(r, o), removable = o.id ? `<button class="delete-offer" type="button" onclick='deleteSharedOffer(${JSON.stringify(String(r.sku))},${JSON.stringify(o.id)})'>Supprimer</button>` : "";
        return `<tr class="competitor-row ${o.custom ? "custom-offer" : ""}"><td colspan="3" class="competitor-indent"><span class="competitor-label">Concurrent</span><br><a class="seller" target="_blank" rel="noopener" href="${esc(url)}">${esc(o.seller)}</a> <button class="edit-link" type="button" onclick='editCompetitorUrl(${JSON.stringify(r.sku)},${JSON.stringify(o.seller)},${JSON.stringify(url)})'>Modifier le lien</button>${removable}</td><td colspan="3"><span class="competitor-label">Prix boîte</span><br><b>${euro(o.price)}</b></td><td colspan="3"><span class="competitor-label">Conditionnement</span><br><b>${oq ? oq + " unités" : "À vérifier"}</b></td><td colspan="3"><span class="competitor-label">Prix unitaire</span><br><b>${euro(unit)}</b></td><td colspan="2"><span class="tag ${o.historicType === "Conditionnement" ? "pack" : "old"}">${o.historicType === "Conditionnement" ? "Conditionnement différent" : o.historicType === "Exact" ? "Comparable strict" : o.historicType || "À vérifier"}</span></td><td colspan="2" class="small muted">${esc(o.title ? `${o.title} · ${o.description}` : o.description)}</td></tr>`;
      }).join("") : `<tr class="competitor-row competitor-empty"><td colspan="16" class="competitor-indent">Aucune offre concurrente directe</td></tr>`;
      const key = encodeURIComponent(r.sku), form = `<tr class="add-competitor-row"><td colspan="16"><div class="competitor-form"><label class="url-field">Lien direct concurrent<input id="cu-${key}" type="url" placeholder="https://fiche-produit-concurrent.fr/..."></label><span class="analysis-note">Le serveur lit automatiquement le prix boîte, le conditionnement, le prix unitaire, le titre, la description et la disponibilité.</span><button class="add-competitor" type="button" onclick='addCompetitor(${JSON.stringify(r.sku)})'>Analyser le lien</button></div></td></tr>`;
      return main + subs + form;
    }).join("") || `<tr><td colspan="16">Aucun résultat.</td></tr>`;
  };

  function applyState(next) {
    if (!next || Number(next.version || 0) < Number(shared.version || 0)) return;
    shared = next;
    document.getElementById("countInc").textContent = rows.filter(r => r.segment === "Incontinence" && !shared.deletedSkus.includes(String(r.sku))).length;
    document.getElementById("countMed").textContent = rows.filter(r => r.segment === "Dispositifs médicaux" && !shared.deletedSkus.includes(String(r.sku))).length;
    refreshFilters();
    render();
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${location.host}${API}/live`);
    socket.onopen = () => { connected = true; setBadge("ok", "Synchronisé en temps réel"); };
    socket.onmessage = event => { try { const message = JSON.parse(event.data); if (message.type === "state") applyState(message.state); } catch {} };
    socket.onclose = () => { connected = false; setBadge("wait", "Reconnexion…"); setTimeout(connect, 2000); };
    socket.onerror = () => socket.close();
  }

  api("/state").then(state => { applyState(state); connect(); }).catch(() => {
    setBadge("error", "Mode local — serveur indisponible");
    render();
  });

  setInterval(async () => {
    if (connected) return;
    try { applyState(await api("/state")); } catch {}
  }, 5000);
})();
