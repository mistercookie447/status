"use strict";

// First the copy from GitHub, then the watcher on the server, asked again every few seconds.
const LIVE = "https://api.herrhebeler.de/status";
const COPY = "https://raw.githubusercontent.com/mistercookie447/status/data/data.json";
const EVERY = 3000;
const DAYS = 90;
const SHORT = 5 * 60000;                    // a day with less downtime than this is yellow, not red
const ZONE = "Europe/Berlin";

const $ = id => document.getElementById(id);
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });                     // 2026-12-29
const dayName = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, dateStyle: "full" });
const shortDay = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, day: "numeric", month: "long" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, timeStyle: "medium" });

let services = [];
let outages = new Map();                    // by id, from both sources
let since = null;
let answered = false;                       // the copy from GitHub is old, only the server itself can say that all is well
let unreachable = null;                     // since when the server doesn't answer this browser

function long(time) {
    const seconds = Math.max(1, Math.round(time / 1000));
    const parts = [[Math.floor(seconds / 86400), "d"], [Math.floor(seconds / 3600) % 24, "h"], [Math.floor(seconds / 60) % 60, "min"], [seconds % 60, "s"]];
    const first = parts.findIndex(([count]) => count);
    return parts.slice(first, first + 2).filter(([count]) => count).map(([count, unit]) => `${count} ${unit}`).join(" ");
}

const isOver = service => outage => outage.service === service || outage.service === "everything";
const end = outage => outage.to ? Date.parse(outage.to) : Date.now();
const TICK = "M4 12.5l5.5 5.5L20 6.5", CROSS = "M5 5l14 14M19 5L5 19";
function icon(path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    svg.firstChild.setAttribute("d", path);
    return svg;
}
const nameOf = id => id === "everything" ? "Everything" : services.find(service => service.id === id)?.name || id;

function take(data) {
    if (data.services) services = data.services;
    if (data.since) since = Date.parse(data.since);
    for (const outage of data.outages || []) outages.set(outage.id, outage);
}

/* ---------- Showing ---------- */

// The days with where they begin and end. Noon is never in the wrong day, not even when the clocks change.
function lastDays() {
    const starts = [];
    const noon = Date.now();
    for (let i = DAYS - 1; i >= 0; i--) starts.push(dayOf.format(noon - i * 86400000));
    return starts;
}

function bars(list) {
    const row = el("div", "days");
    const perDay = new Map();
    for (const outage of list) {
        // An outage over midnight counts for both days
        for (let at = Date.parse(outage.from), stop = end(outage); at < stop;) {
            const day = dayOf.format(at);
            let next = at + Math.min(stop - at, 3600000);
            if (dayOf.format(next - 1) !== day) { next = at; while (dayOf.format(next) === day) next += 1000; }
            const known = perDay.get(day) || { time: 0, ids: new Set() };
            known.time += next - at;
            known.ids.add(outage.id);
            perDay.set(day, known);
            at = next;
        }
    }
    const firstDay = since && dayOf.format(since);
    lastDays().forEach((day, i) => {
        const bar = el("b");
        const known = perDay.get(day);
        const name = shortDay.format(new Date(day + "T12:00:00Z"));
        if (!known && (!firstDay || day < firstDay)) { bar.dataset.level = "none"; bar.dataset.text = name + "\nNot watched yet"; }
        else if (!known) bar.dataset.text = name + "\nNo outage";
        else {
            bar.dataset.level = known.time < SHORT ? "short" : "down";
            bar.dataset.text = `${name}\n${known.ids.size === 1 ? "1 outage" : known.ids.size + " outages"}, ${long(known.time)}`;
        }
        bar.style.setProperty("--i", i);
        row.append(bar);
    });
    return row;
}

function share(list) {
    if (!since) return "";
    const start = Math.max(since, Date.now() - DAYS * 86400000);
    const down = list.reduce((sum, outage) => sum + Math.max(0, end(outage) - Math.max(start, Date.parse(outage.from))), 0);
    const up = 100 * (1 - down / Math.max(1, Date.now() - start));
    return (Math.floor(up * 1000) / 1000).toFixed(up === 100 ? 0 : 3) + " % uptime";       // never rounded up to 100
}

let misses = 0;                             // how often in a row the server hasn't answered
let drawn = "";
function draw() {
    const down = services.filter(service => !service.up);
    const now = $("now");
    let state = "up", text = "All Systems Operational";
    if (unreachable) { state = "down"; text = "Everything is down"; }
    else if (misses) { state = "loading"; text = "No answer, asking again…"; }
    else if (!answered) { state = "loading"; text = "Asking the server…"; }
    else if (down.length === 1) { state = "down"; text = down[0].name + (/^(Login and|Leader|Mine|Games|Feedback|Events|GitHub)/.test(down[0].name) ? " are down" : " is down"); }
    else if (down.length) { state = "down"; text = down.length + " things are down"; }
    if (now.lastElementChild.textContent !== text) {
        now.dataset.state = state;
        now.replaceChildren(...(state === "loading" ? [] : [icon(state === "up" ? TICK : CROSS)]), el("strong", "", text));
    }
    document.title = (state === "down" ? "⚠ " + text : "Status") + " - Herr Hebeler";

    // Drawing it again would close the little window under the mouse, so only when something changed
    const all = [...outages.values()].filter(outage => outage.to || unreachable || !outage.outside);
    if (unreachable && !all.some(outage => !outage.to && outage.service === "everything")) {
        all.push({ id: "now", service: "everything", from: new Date(unreachable).toISOString(), to: null });
    }
    const list = all.sort((a, b) => b.from.localeCompare(a.from));
    const unsure = state === "loading";
    const key = JSON.stringify([unsure, services, list, since, Boolean(unreachable), dayOf.format(Date.now()), list.some(outage => !outage.to) && Math.floor(Date.now() / 1000)]);
    if (key === drawn) return;
    $("services").classList.toggle("fresh", !drawn);
    drawn = key;

    $("services").replaceChildren(...services.map(service => {
        const mine = list.filter(isOver(service.id));
        const isDown = unreachable || !service.up;
        const box = el("div", "service" + (unsure ? " is-unsure" : isDown ? " is-down" : ""));
        const top = el("div", "top");
        const mark = el("span", "mark");
        mark.append(unsure ? "?" : icon(isDown ? CROSS : TICK));
        top.append(el("strong", "", service.name), mark);
        const range = el("div", "range");
        range.append(el("span", "", DAYS + " days ago"), el("i"), el("span", "", share(mine)), el("i"), el("span", "", "Today"));
        box.append(top, bars(mine), range, el("p", "", unsure ? "…" : isDown ? "Down" : "Normal"));
        return box;
    }));

    $("outages-title").hidden = !services.length;
    const recent = list.filter(outage => Date.now() - end(outage) < DAYS * 86400000);
    const byDay = Map.groupBy(recent, outage => dayOf.format(new Date(outage.from)));
    $("outages").replaceChildren(...(recent.length || !services.length ? [...byDay].map(([, items]) => {
        const day = el("div", "day");
        day.append(el("h3", "", dayName.format(new Date(items[0].from))));
        for (const outage of items) {
            const line = el("div", "outage" + (outage.to ? "" : " is-open"));
            const time = el("time", "", clock.format(new Date(outage.from)) + (outage.to ? " to " + clock.format(new Date(outage.to)) : ""));
            time.dateTime = outage.from;
            line.append(time, el("span", "", nameOf(outage.service)), el("span", "", outage.to ? long(end(outage) - Date.parse(outage.from)) : "for " + long(Date.now() - Date.parse(outage.from))));
            day.append(line);
        }
        return day;
    }) : [el("p", "quiet", "None so far.")]));
}

/* ---------- Asking ---------- */

const get = (url, time) => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(time) }).then(answer => answer.ok ? answer.json() : Promise.reject(new Error(answer.status)));

async function ask() {
    try {
        take(await get(LIVE, 3000));
        misses = 0;
        answered = true;
        unreachable = null;
    } catch {
        // One miss can be anything. And when this device is offline, it's not the server's fault.
        if (navigator.onLine && ++misses >= 2) unreachable ??= Date.now();
    }
    draw();
    setTimeout(ask, misses ? 500 : EVERY);
}

get(COPY, 10000).then(data => {
    const live = services.length > 0;
    const known = [services, since, new Map(outages)];
    take(data);
    // The live answer is always newer
    if (live) { [services, since] = known; for (const [id, outage] of known[2]) outages.set(id, outage); }
    draw();
}).catch(() => {});
ask();
document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
