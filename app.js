(function () {
  "use strict";

  var TZ = "Pacific/Auckland";
  var STALE_AFTER_HOURS = 30;

  // ---------- formatting ----------
  var nf0 = new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 0 });
  var nf2 = new Intl.NumberFormat("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function money(v) { return v == null ? "–" : "NZ$" + nf2.format(v); }
  function moneyShort(v) { return v == null ? "–" : "NZ$" + nf0.format(v); }
  function int(v) { return nf0.format(v || 0); }
  function pct(v) { return v == null ? "–" : nf2.format(v) + "%"; }
  function ratio(a, b) { return b > 0 ? a / b : null; }

  function dateLong(iso) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  function dateShort(iso) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });
  }
  function daysInclusive(since, until) {
    var a = Date.parse(since + "T00:00:00Z"), b = Date.parse(until + "T00:00:00Z");
    return Math.round((b - a) / 86400000) + 1;
  }
  function timestamp(iso) {
    return new Date(iso).toLocaleString("en-NZ", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ, timeZoneName: "short" });
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function $(id) { return document.getElementById(id); }

  // Turn "Ad #6 - Refunding Users" into "Refunding Users"
  function shortAdName(name) {
    var m = /^Ad\s*#\s*\d+\s*-\s*(.+)$/i.exec(name);
    return (m ? m[1] : name).replace(/\.(png|jpe?g|mp4|mov)$/i, "").replace(/^["“”']|["“”']$/g, "");
  }

  function derive(t) {
    return {
      cpl: ratio(t.spend, t.leads),
      ctr: t.impressions ? (t.clicks / t.impressions) * 100 : null,
      linkCtr: t.impressions ? (t.linkClicks / t.impressions) * 100 : null
    };
  }

  // ---------- funnel ----------
  // stages: [{ label, value, rateLabel, rate, status: 'great'|'good'|'watch'|'poor'|null, note }]
  var STATUS_LABELS = { great: "Great - Above average", good: "Good - On track", watch: "Ok - Watch", poor: "Low - Take action" };
  function renderFunnel(containerId, stages) {
    var max = Math.max.apply(null, stages.map(function (s) { return s.value || 0; })) || 1;
    var html = stages.map(function (s, i) {
      var width = Math.max(6, (s.value / max) * 100);
      var statusCls = s.status ? " funnel__bar--" + s.status : "";
      var rateCls = s.status ? " funnel__rate--" + s.status : "";
      var statusLabel = STATUS_LABELS[s.status] || "";
      return '<div class="funnel__row">' +
          '<div class="funnel__meta">' +
            '<div class="funnel__step">' + String(i + 1).padStart(2, "0") + "</div>" +
            '<div><div class="funnel__label">' + esc(s.label) + '</div><div class="funnel__value">' + int(s.value) + "</div></div>" +
          "</div>" +
          '<div class="funnel__bar-col">' +
            '<div class="funnel__bar-wrap"><div class="funnel__bar' + statusCls + '" style="width:' + width.toFixed(1) + '%"></div></div>' +
            (i > 0 ? '<div class="funnel__rate' + rateCls + '">' + esc(s.rateLabel) + (statusLabel ? ' <span class="funnel__status funnel__status--' + s.status + '">' + statusLabel + "</span>" : "") + "</div>" : "") +
            (s.note ? '<div class="funnel__note">' + esc(s.note) + "</div>" : "") +
          "</div>" +
        "</div>";
    }).join("");
    $(containerId).innerHTML = '<div class="funnel-diagram">' + html + "</div>";
  }

  function rateStatus(rate, great, good, watch) {
    // rate in %, great/good/watch are lower bounds, descending
    if (rate == null) return null;
    if (rate >= great) return "great";
    if (rate >= good) return "good";
    if (rate >= watch) return "watch";
    return "poor";
  }

  // ---------- META TAB ----------
  // data/meta-daily.json holds one row per ad per day. Every figure on the Meta tab is
  // added up from those rows for the date range the viewer picks.
  var meta, commentaryData, range, camp = "all";
  var FIELDS = ["impressions", "clicks", "linkClicks", "landingPageViews", "leads", "registrations", "spend"];

  function addDays(iso, n) {
    var d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function maxDate(a, b) { return a > b ? a : b; }
  function minDate(a, b) { return a < b ? a : b; }
  function zero() { var t = {}; FIELDS.forEach(function (f) { t[f] = 0; }); return t; }
  function addInto(t, vals) { for (var i = 0; i < FIELDS.length; i++) t[FIELDS[i]] += vals[i]; }
  function roundSpend(t) { t.spend = Math.round(t.spend * 100) / 100; return t; }

  // ----- campaigns -----
  function campaignIds() {
    return Object.keys(meta.campaigns).sort(function (a, b) { return meta.campaigns[a].start < meta.campaigns[b].start ? -1 : 1; });
  }
  function campById(key) {
    return campaignIds().filter(function (id) { return meta.campaigns[id].key === key; })[0] || null;
  }
  function activeStart() { return camp === "all" ? meta.since : meta.campaigns[camp].start; }
  function inCamp(adId, c) {
    var ad = meta.ads[adId];
    return (c || camp) === "all" || (ad && ad.campaignId === (c || camp));
  }

  function aggregate(from, to, c) {
    c = c || camp;
    var totals = zero(), bySet = {}, byAd = {};
    Object.keys(meta.ads).forEach(function (id) { if (inCamp(id, c)) bySet[meta.ads[id].adsetId] = zero(); });
    meta.rows.forEach(function (r) {
      if (r[0] < from || r[0] > to || !inCamp(r[1], c)) return;
      var vals = r.slice(2), ad = meta.ads[r[1]];
      addInto(totals, vals);
      if (ad) {
        addInto(bySet[ad.adsetId] || (bySet[ad.adsetId] = zero()), vals);
        addInto(byAd[r[1]] || (byAd[r[1]] = zero()), vals);
      }
    });
    roundSpend(totals);
    var adsets = Object.keys(bySet).map(function (id) {
      var s = roundSpend(bySet[id]); s.id = id; s.label = meta.adsets[id] || id; return s;
    });
    var ads = Object.keys(byAd).map(function (id) {
      var a = roundSpend(byAd[id]); a.id = id; a.name = meta.ads[id].name; a.adsetId = meta.ads[id].adsetId; return a;
    });
    return { from: from, to: to, totals: totals, adsets: adsets, ads: ads };
  }

  // ----- date range -----
  var PRESETS = [
    { id: "last3", label: "Last 3 days" },
    { id: "last7", label: "Last 7 days" },
    { id: "last14", label: "Last 14 days" },
    { id: "last30", label: "Last 30 days" },
    { id: "thisMonth", label: "This month" },
    { id: "lastMonth", label: "Last month" },
    { id: "toDate", label: "Since launch" }
  ];

  function presetRange(id) {
    var end = meta.through, start = activeStart();
    var lastN = /^last(\d+)$/.exec(id);
    if (lastN) return { from: maxDate(start, addDays(end, 1 - Number(lastN[1]))), to: end };
    if (id === "thisMonth") return { from: maxDate(start, end.slice(0, 8) + "01"), to: end };
    if (id === "lastMonth") {
      var firstThis = end.slice(0, 8) + "01", lastPrev = addDays(firstThis, -1);
      if (lastPrev < start) return null;
      return { from: maxDate(start, lastPrev.slice(0, 8) + "01"), to: lastPrev };
    }
    return { from: start, to: end }; // toDate
  }

  function rangeLabel(r) {
    var p = PRESETS.filter(function (x) { return x.id === r.preset; })[0];
    return p ? p.label : "Custom range";
  }
  function rangeDates(r) {
    return r.from === r.to ? dateLong(r.from) : dateShort(r.from) + " to " + dateLong(r.to);
  }

  function readHash() {
    var h = {};
    location.hash.replace(/^#/, "").split("&").forEach(function (kv) {
      var p = kv.split("="); if (p[0]) h[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
    });
    camp = (h.campaign && campById(h.campaign)) || "all";
    var iso = /^\d{4}-\d{2}-\d{2}$/;
    if (iso.test(h.from || "") && iso.test(h.to || "")) {
      var from = maxDate(activeStart(), minDate(h.from, h.to)), to = minDate(meta.through, maxDate(h.from, h.to));
      if (from <= to) return { preset: "custom", from: from, to: to };
    }
    if (h.range && presetRange(h.range)) { var pr = presetRange(h.range); return { preset: h.range, from: pr.from, to: pr.to }; }
    return null;
  }
  function writeHash() {
    var h = (camp === "all" ? "" : "campaign=" + meta.campaigns[camp].key + "&") +
      (range.preset === "custom" ? "from=" + range.from + "&to=" + range.to : "range=" + range.preset);
    if (location.hash.replace(/^#/, "") !== h) history.replaceState(null, "", "#" + h);
  }

  function setRange(r) {
    range = r;
    writeHash();
    renderCampaignControls();
    renderRangeControls();
    renderMetaRange();
  }

  // Switching campaign keeps the same preset (recalculated from that campaign's start date),
  // or clips a custom range to the dates the campaign has been running.
  function setCampaign(c) {
    camp = c;
    buildPresetButtons();
    var r = range;
    if (r.preset !== "custom" && presetRange(r.preset)) {
      var pr = presetRange(r.preset); r = { preset: r.preset, from: pr.from, to: pr.to };
    } else {
      var from = maxDate(activeStart(), r.from), to = r.to;
      if (from > to) { var p7 = presetRange("last7"); r = { preset: "last7", from: p7.from, to: p7.to }; }
      else r = { preset: r.preset === "custom" ? "custom" : "toDate", from: from, to: to };
    }
    setRange(r);
  }

  function setupCampaignControls() {
    var wrap = $("campaign-picker");
    var opts = [{ id: "all", label: "All campaigns", sub: "Combined" }].concat(campaignIds().map(function (id) {
      var c = meta.campaigns[id];
      return { id: id, label: c.label, sub: "Live since " + dateShort(c.start), isNew: daysInclusive(c.start, meta.through) <= 30 };
    }));
    wrap.innerHTML = opts.map(function (o) {
      return '<button type="button" class="camp-btn" data-camp="' + esc(o.id) + '">' +
        '<span class="camp-btn__label">' + esc(o.label) + (o.isNew ? ' <span class="camp-btn__new">New</span>' : "") + "</span>" +
        '<span class="camp-btn__sub">' + esc(o.sub) + "</span></button>";
    }).join("");
    wrap.addEventListener("click", function (e) {
      var b = e.target.closest("[data-camp]");
      if (b && b.dataset.camp !== camp) setCampaign(b.dataset.camp);
    });
  }

  function renderCampaignControls() {
    document.querySelectorAll("#campaign-picker .camp-btn").forEach(function (b) {
      var on = b.dataset.camp === camp;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function buildPresetButtons() {
    $("range-presets").innerHTML = PRESETS.filter(function (p) { return presetRange(p.id); }).map(function (p) {
      return '<button type="button" class="period-btn" data-preset="' + p.id + '">' + esc(p.label) + "</button>";
    }).join("") + '<button type="button" class="period-btn" data-preset="custom">Custom dates</button>';
    [$("range-from"), $("range-to")].forEach(function (el) { el.min = activeStart(); el.max = meta.through; });
    $("range-note").textContent = "Data available " + dateLong(activeStart()) + " to " + dateLong(meta.through) + ".";
  }

  function setupRangeControls() {
    var wrap = $("range-presets");
    buildPresetButtons();

    wrap.addEventListener("click", function (e) {
      var b = e.target.closest("[data-preset]");
      if (!b) return;
      var id = b.dataset.preset;
      if (id === "custom") {
        $("range-custom").hidden = false;
        $("range-from").focus();
        return;
      }
      var pr = presetRange(id);
      $("range-custom").hidden = true;
      setRange({ preset: id, from: pr.from, to: pr.to });
    });

    $("range-custom").addEventListener("submit", function (e) {
      e.preventDefault();
      var a = $("range-from").value, b = $("range-to").value;
      if (!a || !b) { $("range-error").textContent = "Pick both a start and an end date."; return; }
      var from = maxDate(activeStart(), minDate(a, b)), to = minDate(meta.through, maxDate(a, b));
      if (from > to) { $("range-error").textContent = "Pick dates between " + dateLong(activeStart()) + " and " + dateLong(meta.through) + "."; return; }
      $("range-error").textContent = "";
      setRange({ preset: "custom", from: from, to: to });
    });
  }

  function renderRangeControls() {
    document.querySelectorAll("#range-presets .period-btn").forEach(function (b) {
      b.classList.toggle("is-active", b.dataset.preset === range.preset);
      b.setAttribute("aria-pressed", b.dataset.preset === range.preset ? "true" : "false");
    });
    $("range-from").value = range.from;
    $("range-to").value = range.to;
    $("range-custom").hidden = range.preset !== "custom";
  }

  // ----- sections -----
  function renderHero() {
    $("updated").textContent = "Data last updated: " + timestamp(meta.updatedAt);

    var ageHours = (Date.now() - Date.parse(meta.updatedAt)) / 3600000;
    if (ageHours > STALE_AFTER_HOURS) {
      var n = $("stale");
      n.hidden = false;
      n.textContent = "Heads up: these figures have not refreshed since " + timestamp(meta.updatedAt) + ". Use the “Request update” button above to let Lean In Digital know.";
    }
  }

  function campaignTitle() {
    return camp === "all" ? "All Meta campaigns combined" : meta.campaigns[camp].label + " campaign";
  }

  function renderResults(p) {
    var t = p.totals, x = derive(t);
    $("hero-sub").textContent = camp === "all"
      ? campaignIds().length + " Meta campaigns · Reporting from " + dateLong(meta.since)
      : meta.campaigns[camp].label + " campaign · Started " + dateLong(meta.campaigns[camp].start);
    $("results-title").textContent = rangeLabel(range);
    $("results-sub").textContent = rangeDates(p) + " (" + daysInclusive(p.from, p.to) + (p.from === p.to ? " day" : " days") + "), " +
      (camp === "all" ? "all campaigns combined" : meta.campaigns[camp].name);

    var nn = $("camp-new-note");
    if (camp !== "all" && daysInclusive(meta.campaigns[camp].start, meta.through) <= 30) {
      nn.hidden = false;
      nn.textContent = "New campaign: launched " + dateLong(meta.campaigns[camp].start) + ". Meta is still learning who to show these ads to, so treat early results as a signal rather than a verdict.";
    } else nn.hidden = true;

    var kpis = [
      { v: int(t.leads), l: "Results", primary: true },
      { v: money(x.cpl), l: "Cost per result", primary: true },
      { v: moneyShort(t.spend), l: "Spend" }
    ];
    $("kpis").innerHTML = kpis.map(function (k) {
      return '<div class="kpi' + (k.primary ? " kpi--primary" : "") + '"><div class="kpi__label">' + esc(k.l) + '</div><div class="kpi__value">' + esc(k.v) + "</div></div>";
    }).join("");

    var stats = [
      [int(t.impressions), "Impressions"],
      [int(t.clicks), "Clicks (all)"],
      [pct(x.ctr), "CTR (all)"],
      [int(t.linkClicks), "Link clicks"],
      [pct(x.linkCtr), "Link CTR"],
      [money(t.impressions ? (t.spend / t.impressions) * 1000 : null), "CPM"],
      [int(t.landingPageViews), "Landing-page views"]
    ];
    $("stats").innerHTML = stats.map(function (s) {
      return '<div class="stat"><div class="stat__value">' + esc(s[0]) + '</div><div class="stat__label">' + esc(s[1]) + "</div></div>";
    }).join("");
  }

  function renderMetaFunnel(p) {
    var t = p.totals;
    var ctr = ratio(t.linkClicks, t.impressions);
    var lpvRate = ratio(t.landingPageViews, t.linkClicks);
    var leadRate = ratio(t.leads, t.landingPageViews);
    var ctrPct = ctr == null ? null : ctr * 100;
    var lpvPct = lpvRate == null ? null : lpvRate * 100;
    var leadPct = leadRate == null ? null : leadRate * 100;

    renderFunnel("meta-funnel", [
      { label: "Impressions", value: t.impressions },
      {
        label: "Link clicks", value: t.linkClicks,
        rateLabel: pct(ctrPct) + " click-through",
        status: rateStatus(ctrPct, 3, 2, 1),
        note: ctrPct != null && ctrPct < 1 ? "Low click-through — the ad or audience may need attention before spend." : null
      },
      {
        label: "Landing page views", value: t.landingPageViews,
        rateLabel: pct(lpvPct) + " of clicks loaded the page",
        status: rateStatus(lpvPct, 85, 70, 40),
        note: lpvPct != null && lpvPct < 70 ? "A chunk of clicks aren't reaching the landing page — worth checking load speed or link setup." : null
      },
      {
        label: "Leads", value: t.leads,
        rateLabel: pct(leadPct) + " of landing page views became a lead",
        status: rateStatus(leadPct, 5, 3, 1),
        note: leadPct != null && leadPct < 1 ? "Page is getting seen but not converting — look at the landing page itself, not the ad." : null
      }
    ]);
  }

  function deltaBadge(now, prev, higherIsBetter) {
    if (now == null || prev == null || prev === 0) return '<span class="delta">No comparison</span>';
    var change = ((now - prev) / prev) * 100;
    var cls = "delta";
    if (higherIsBetter !== null && Math.abs(change) >= 0.5) {
      var good = higherIsBetter ? change > 0 : change < 0;
      cls += good ? " delta--good" : " delta--bad";
    }
    var arrow = change > 0 ? "▲" : change < 0 ? "▼" : "";
    return '<span class="' + cls + '">' + arrow + " " + nf0.format(Math.abs(change)) + "% vs previous period</span>";
  }

  // Compares the selected range with the same number of days immediately before it.
  function renderMomentum(p) {
    var len = daysInclusive(p.from, p.to);
    var prevTo = addDays(p.from, -1), prevFrom = addDays(p.from, -len);
    $("momentum-title").textContent = "Compared with the previous " + len + (len === 1 ? " day" : " days");
    if (prevFrom < activeStart()) {
      $("momentum-sub").textContent = rangeDates(p) + ". There isn't a full " + len + "-day period before this one in the campaign, so there's nothing to compare against. Pick a later or shorter range to see a comparison.";
      $("compare").innerHTML = "";
      return;
    }
    var q = aggregate(prevFrom, prevTo);
    var a = p.totals, b = q.totals, xa = derive(a), xb = derive(b);
    $("momentum-sub").textContent = rangeDates(p) + ", compared with " + rangeDates(q) + ".";
    var cards = [
      { l: "Spend", now: a.spend, prev: b.spend, fmt: money, better: null },
      { l: "Results", now: a.leads, prev: b.leads, fmt: int, better: true },
      { l: "Cost per lead", now: xa.cpl, prev: xb.cpl, fmt: money, better: false },
      { l: "Link clicks", now: a.linkClicks, prev: b.linkClicks, fmt: int, better: true }
    ];
    $("compare").innerHTML = cards.map(function (c) {
      return '<div class="delta-card"><div class="delta-card__label">' + esc(c.l) + '</div><div class="delta-card__value">' + esc(c.fmt(c.now)) +
        '</div><div class="delta-card__prev">Previous period: ' + esc(c.fmt(c.prev)) + "</div>" + deltaBadge(c.now, c.prev, c.better) + "</div>";
    }).join("");
  }

  function renderAdsets(p) {
    var sets = p.adsets.filter(function (s) { return s.impressions || s.spend; });
    $("adsets-sub").textContent = rangeDates(p) + ".";
    var labelsShown = p.adsets.map(function (s) { return s.label; });
    $("adsets-title").textContent = labelsShown.length > 1 && labelsShown.length <= 3 ? labelsShown.join(" versus ") : "Ad sets";
    if (!sets.length) {
      $("adsets").innerHTML = '<p class="section__sub">No ad-set delivery in this range.</p>';
      $("share").innerHTML = "";
      return;
    }
    var totalLeads = sets.reduce(function (s, a) { return s + a.leads; }, 0);
    var leadId = totalLeads ? sets.slice().sort(function (a, b) { return b.leads - a.leads || (ratio(a.spend, a.leads) || 1e9) - (ratio(b.spend, b.leads) || 1e9); })[0].id : null;

    $("adsets").innerHTML = sets.map(function (s) {
      var x = derive(s);
      return '<article class="adset' + (s.id === leadId ? " adset--lead" : "") + '">' +
        '<div class="adset__eyebrow">Ad set</div><h3>' + esc(s.label) + "</h3>" +
        '<div class="adset__main">' +
          '<div><div class="v">' + int(s.leads) + '</div><div class="l">Results</div></div>' +
          '<div><div class="v">' + money(x.cpl) + '</div><div class="l">Cost per lead</div></div>' +
          '<div><div class="v">' + money(s.spend) + '</div><div class="l">Spend</div></div>' +
        "</div>" +
        '<div class="adset__minor">' +
          '<div><div class="v">' + int(s.impressions) + '</div><div class="l">Impressions</div></div>' +
          '<div><div class="v">' + int(s.clicks) + '</div><div class="l">Clicks</div></div>' +
          '<div><div class="v">' + pct(x.ctr) + '</div><div class="l">CTR</div></div>' +
          '<div><div class="v">' + int(s.registrations) + '</div><div class="l">Registrations</div></div>' +
        "</div></article>";
    }).join("");

    if (totalLeads > 0 && sets.length === 2) {
      var w = (sets[0].leads / totalLeads) * 100;
      $("share").innerHTML = '<div class="share__labels"><span>Share of the ' + int(totalLeads) + " Results</span><span>" +
        sets.map(function (s) { return esc(s.label) + " " + int(s.leads); }).join(" · ") + "</span></div>" +
        '<div class="share__bar" role="img" aria-label="Lead share by ad set"><span style="width:' + w.toFixed(2) + '%"></span><span style="width:' + (100 - w).toFixed(2) + '%"></span></div>';
    } else {
      $("share").innerHTML = "";
    }
  }

  var AD_SCREENSHOTS = {
    "120251375340930660": "assets/ad-refunding-users.png",
    "120251989123830660": "assets/ad-refunding-repost.png",
    "120251973415040660": "assets/ad-ird-letter.png",
    "120251375340970660": "assets/ad-wife.png",
    "120251376356230660": "assets/ad-47gst.png",
    "120252589699690660": "assets/ad-ird-notification.png",
    "120252576156710660": "assets/ad-refunding-day7.png"
  };

  function renderAds(p) {
    var labels = meta.adsets;
    $("ads-period").textContent = rangeDates(p);
    $("ads-sub").textContent = "Ranked by Meta-reported leads, then cost per lead, for " + rangeDates(p) + ".";
    $("all-title").textContent = "All ads, " + rangeLabel(range).toLowerCase();
    $("all-ads-sub").textContent = rangeDates(p) + ". Ads with no delivery in this range are hidden.";

    var top = p.ads.filter(function (a) { return a.leads > 0; }).sort(function (a, b) {
      return b.leads - a.leads || a.spend / a.leads - b.spend / b.leads;
    }).slice(0, 3);

    $("top-ads").innerHTML = top.length ? top.map(function (a, i) {
      var x = derive(a);
      var shot = AD_SCREENSHOTS[a.id];
      return '<article class="ad-card">' +
        (shot ? '<img class="ad-card__shot" src="' + esc(shot) + '" alt="' + esc(shortAdName(a.name)) + ' ad creative">' : "") +
        '<div class="ad-card__rank">' + String(i + 1).padStart(2, "0") + " · " + esc(labels[a.adsetId] || "") + "</div>" +
        "<h3>" + esc(shortAdName(a.name)) + "</h3>" +
        '<div class="ad-card__cpl">' + money(x.cpl) + " <small>per lead</small></div>" +
        '<div class="ad-card__grid">' +
          '<div><div class="v">' + int(a.leads) + '</div><div class="l">Leads</div></div>' +
          '<div><div class="v">' + moneyShort(a.spend) + '</div><div class="l">Spent</div></div>' +
          '<div><div class="v">' + int(a.impressions) + '</div><div class="l">Impressions</div></div>' +
          '<div><div class="v">' + int(a.clicks) + '</div><div class="l">Clicks</div></div>' +
          '<div><div class="v">' + pct(x.ctr) + '</div><div class="l">CTR</div></div>' +
          '<div><div class="v">' + int(a.linkClicks) + '</div><div class="l">Link clicks</div></div>' +
        "</div></article>";
    }).join("") : '<p class="section__sub">No ads reported leads in this date range.</p>';

    var rows = p.ads.filter(function (a) { return a.impressions || a.spend; }).sort(function (a, b) { return b.spend - a.spend; });
    $("ads-table").querySelector("tbody").innerHTML = rows.length ? rows.map(function (a) {
      var x = derive(a);
      return "<tr><td>" + esc(shortAdName(a.name)) + '</td><td class="muted">' + esc(labels[a.adsetId] || "") + "</td>" +
        '<td class="num">' + money(a.spend) + '</td><td class="num">' + int(a.impressions) + '</td><td class="num">' + pct(x.ctr) +
        '</td><td class="num">' + int(a.linkClicks) + '</td><td class="num">' + int(a.leads) + '</td><td class="num">' + (a.leads ? money(x.cpl) : '<span class="muted">–</span>') + "</td></tr>";
    }).join("") : '<tr><td colspan="8" class="muted">No ad delivery in this range.</td></tr>';
  }

  // Hand-written notes from data/commentary.json. These describe the period they were written
  // for, so they are labelled with their review date rather than following the date filter.
  function renderCommentary(c) {
    var reviewed = c.reviewedOn ? "Lean In Digital note, " + dateLong(c.reviewedOn) + ": " : "Lean In Digital note: ";
    if (c.adsetTakeaway) $("adset-takeaway").innerHTML = "<strong>" + esc(reviewed) + "</strong>" + esc(c.adsetTakeaway);
    if (c.creativeNote) $("creative-note").innerHTML = "<strong>" + esc(reviewed) + "</strong>" + esc(c.creativeNote);
    if (c.reviewedOn) $("reviewed").textContent = "Written by Lean In Digital on " + dateLong(c.reviewedOn) + (c.reviewedBy ? " by " + c.reviewedBy : "") + ". The figures above update daily; this commentary is updated when we review the account.";
    function items(list) {
      return (list || []).map(function (s) { return "<li><div><h4>" + esc(s.title) + "</h4><p>" + esc(s.body) + "</p></div></li>"; }).join("");
    }
    $("findings").innerHTML = items(c.findings);
    $("next-steps").innerHTML = items(c.nextSteps);
    if (c.budget && c.budget.length) {
      $("budget").innerHTML = '<p class="budget__title">Budget plan</p>' + c.budget.map(function (b) {
        return '<div class="budget__item"><div class="v">' + esc(b.value) + '</div><div class="l">' + esc(b.label) + "</div></div>";
      }).join("");
    } else {
      $("budget").hidden = true;
    }
    if (c.contactEmail) {
      $("contact").innerHTML = 'Questions? Email <a href="mailto:' + esc(c.contactEmail) + '">' + esc(c.contactEmail) + "</a>";
    }
  }

  // Side-by-side table of every campaign, shown on the "All campaigns" view.
  function renderCampaignTable(p) {
    var sec = $("campaigns-section");
    sec.hidden = camp !== "all";
    if (camp !== "all") return;
    $("campaigns-sub").textContent = rangeDates(p) + ". Select a campaign above to see its full breakdown.";
    $("campaigns-table").querySelector("tbody").innerHTML = campaignIds().map(function (id) {
      var t = aggregate(p.from, p.to, id).totals, x = derive(t);
      return '<tr class="is-link" data-camp="' + esc(id) + '"><td><strong>' + esc(meta.campaigns[id].label) + '</strong><div class="muted">Since ' + esc(dateShort(meta.campaigns[id].start)) + "</div></td>" +
        '<td class="num">' + money(t.spend) + '</td><td class="num">' + int(t.impressions) + '</td><td class="num">' + pct(x.linkCtr) +
        '</td><td class="num">' + int(t.leads) + '</td><td class="num">' + (t.leads ? money(x.cpl) : '<span class="muted">–</span>') +
        '</td><td class="num">' + int(t.registrations) + "</td></tr>";
    }).join("");
  }

  function renderMetaRange() {
    var p = aggregate(range.from, range.to);
    var showNotes = camp === "all" || meta.campaigns[camp].key === "signups";
    $("adset-takeaway").hidden = !showNotes;
    $("creative-note").hidden = !showNotes;
    renderCampaignTable(p);
    renderResults(p);
    renderMetaFunnel(p);
    renderMomentum(p);
    renderAdsets(p);
    renderAds(p);
  }

  function initMeta(d, c) {
    meta = d; commentaryData = c;
    renderHero();
    var initial = readHash();
    setupCampaignControls();
    setupRangeControls();
    $("campaigns-table").addEventListener("click", function (e) {
      var tr = e.target.closest("[data-camp]");
      if (tr) { setCampaign(tr.dataset.camp); $("campaign-picker").scrollIntoView({ behavior: "smooth", block: "start" }); }
    });
    if (!initial) { var pr = presetRange("last7"); initial = { preset: "last7", from: pr.from, to: pr.to }; }
    renderCommentary(commentaryData);
    setRange(initial);
    window.addEventListener("hashchange", function () {
      var before = camp, r = readHash();
      if (r && (camp !== before || r.from !== range.from || r.to !== range.to || r.preset !== range.preset)) { buildPresetButtons(); setRange(r); }
    });
  }

  // ---------- GOOGLE TAB ----------
  function renderGoogle(g) {
    $("g-campaign-pill").textContent = g.campaign.name;
    $("g-results-sub").textContent = g.window.label + " (" + dateLong(g.window.since) + " to " + dateLong(g.window.until) + ").";
    $("g-updated").textContent = "Data last updated: " + timestamp(g.updatedAt);
    $("g-funnel-sub").textContent = "Impressions → clicks → conversions, " + g.window.label.toLowerCase() + ".";
    var t = g.totals;
    var ctr = ratio(t.clicks, t.impressions);
    var cpc = ratio(t.cost, t.clicks);
    var kpis = [
      { v: int(t.impressions), l: "Impressions" },
      { v: int(t.clicks), l: "Clicks", primary: true },
      { v: pct(ctr == null ? null : ctr * 100), l: "CTR" },
      { v: moneyShort(t.cost), l: "Cost", primary: true },
      { v: money(cpc), l: "Cost per click" },
      { v: int(t.conversions), l: "Conversions" }
    ];
    $("g-kpis").innerHTML = kpis.map(function (k) {
      return '<div class="kpi' + (k.primary ? " kpi--primary" : "") + '"><div class="kpi__label">' + esc(k.l) + '</div><div class="kpi__value">' + esc(k.v) + "</div></div>";
    }).join("");

    if (g.newCampaignNote) {
      $("g-new-note").hidden = false;
      $("g-new-note").textContent = g.newCampaignNote;
    }
    if (g.trackingNote) {
      $("g-tracking-note").hidden = false;
      $("g-tracking-note").textContent = g.trackingNote;
    }

    var ctrPct = ctr == null ? null : ctr * 100;
    var convRate = ratio(t.conversions, t.clicks);
    var convPct = convRate == null ? null : convRate * 100;
    renderFunnel("google-funnel", [
      { label: "Impressions", value: t.impressions },
      {
        label: "Clicks", value: t.clicks,
        rateLabel: pct(ctrPct) + " click-through",
        status: rateStatus(ctrPct, 6, 4, 2)
      },
      {
        label: "Conversions", value: t.conversions,
        rateLabel: pct(convPct) + " of clicks converted",
        status: null,
        note: "Conversion tracking needs fixing (see note above) — treat this stage as directional, not final."
      }
    ]);

    $("g-themes-sub").textContent = g.themesNote || "";
    $("g-themes").innerHTML = g.searchThemes.map(function (th) {
      return '<article class="theme-card"><h3>' + esc(th.theme) + "</h3>" +
        '<div class="theme-card__stats"><span>' + int(th.clicks) + " clicks</span><span>" + money(th.cost) + "</span><span>" + int(th.conversions) + " conv</span></div>" +
        '<p class="theme-card__terms">' + th.terms.map(esc).join(" · ") + "</p></article>";
    }).join("");

    $("g-keywords-sub").textContent = g.keywordsNote || "";
    $("g-keywords-table").querySelector("tbody").innerHTML = g.topKeywords.map(function (k) {
      return "<tr><td>" + esc(k.text) + '</td><td class="muted">' + esc(k.matchType) + '</td><td class="num">' + int(k.impressions) +
        '</td><td class="num">' + int(k.clicks) + '</td><td class="num">' + pct(k.ctr) + '</td><td class="num">' + money(k.cost) +
        '</td><td class="num">' + int(k.conversions) + "</td></tr>";
    }).join("");
  }

  // ---------- platform tabs ----------
  function setupPlatformTabs() {
    var tabs = document.querySelectorAll(".platform-tab");
    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        tabs.forEach(function (t) { t.classList.toggle("is-active", t === tab); t.setAttribute("aria-selected", t === tab ? "true" : "false"); });
        var platform = tab.dataset.platform;
        $("panel-meta").hidden = platform !== "meta";
        $("panel-google").hidden = platform !== "google";
      });
    });
  }

  function load(path) {
    return fetch(path + "?v=" + Date.now(), { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error(path + " returned " + r.status);
      return r.json();
    });
  }

  setupPlatformTabs();

  Promise.all([load("data/meta-daily.json"), load("data/commentary.json"), load("data/google.json")]).then(function (res) {
    initMeta(res[0], res[1]);
    renderGoogle(res[2]);
  }).catch(function (err) {
    $("hero-sub").textContent = "The latest figures could not be loaded. Please refresh in a minute.";
    console.error(err);
  });
})();
