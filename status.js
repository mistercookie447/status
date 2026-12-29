"use strict";

// First the copy from GitHub, then the watcher on the server, asked again every few seconds.
const LIVE = "https://api.herrhebeler.de/status";
const COPY = "https://raw.githubusercontent.com/mistercookie447/status/data/data.json";
const EVERY = 3000;
const DAYS = 90;
const SHORT = 5 * 60000;                    // a day with less downtime than this is yellow, not red
const ZONE = "Europe/Berlin";

// What gets its own box. The watcher looks at more than that, the rest is in the last one.
const GROUPS = [
    { name: "Website", parts: ["website", "internet"] },
    { name: "Login", parts: ["accounts"] },
    { name: "Wikihebeler", parts: ["wiki"] },
    { name: "Kauderwelsch", parts: ["kauderwelsch"] },
    { name: "Leaderboards", parts: ["stats", "minecraft"] },
    { name: "Everything else", parts: [] }
];
const NAMES = { internet: "Website", accounts: "Login", minecraft: "Minecraft leaderboards", feedback: "Feedback Hub", changelog: "Changelog" };
const groupOf = id => GROUPS.find(group => group.parts.includes(id)) || GROUPS.at(-1);
const TOGETHER = 60000;                     // outages this close to each other are one event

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
const minute = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, timeStyle: "short" });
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
const nameOf = id => id === "everything" ? "Everything" : NAMES[id] || services.find(service => service.id === id)?.name || id;

// Outages that overlap or follow each other closely become one: { from, to, names }, newest first
function events(list, distance) {
    const found = [];
    for (const outage of [...list].sort((a, b) => a.from.localeCompare(b.from))) {
        const from = Date.parse(outage.from);
        const last = found.at(-1);
        if (last && from - last.to <= distance) {
            last.to = Math.max(last.to, end(outage));
            last.open ||= !outage.to;
            last.ids.add(outage.service);
        } else found.push({ from, to: end(outage), open: !outage.to, ids: new Set([outage.service]) });
    }
    return found.reverse();
}

function take(data) {
    if (data.services) services = data.services;
    if (data.since) since = Date.parse(data.since);
    for (const outage of data.outages || []) outages.set(outage.id, outage);
}

/* ---------- Showing ---------- */

// The bars always cover all the time there is, so they are full from the first hour on:
// one is a minute at first, later an hour, and a day in the end.
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720].map(minutes => minutes * MINUTE);
const stepNow = () => STEPS.find(step => Date.now() - since <= DAYS * step) || DAY;

// When a day begins, which is one or two hours before it does in UTC
const midnight = day => [2, 1].map(hours => Date.parse(day + "T00:00:00Z") - hours * HOUR).find(at => dayOf.format(at) === day);

function slots() {
    const now = Date.now(), step = stepNow();
    const starts = [];
    if (step === DAY) {
        const first = dayOf.format(since);
        for (let i = DAYS - 1; i >= 0; i--) {
            const day = dayOf.format(now - i * DAY);
            if (day >= first && starts.at(-1)?.day !== day) starts.push({ day, from: midnight(day) });
        }
    } else {
        const shift = midnight(dayOf.format(now)) % step;               // so that they begin at round times here
        for (let at = Math.floor((since - shift) / step) * step + shift; at < now; at += step) starts.push({ from: at });
    }
    return starts.slice(-DAYS).map((slot, i, all) => ({ from: slot.from, to: all[i + 1]?.from ?? (step === DAY ? now : slot.from + step) }));
}

function bars(list) {
    const row = el("div", "days");
    const step = stepNow(), today = dayOf.format(Date.now());
    slots().forEach((slot, i, all) => {
        const bar = el("b");
        const hit = list.filter(outage => outage.from < slot.to && outage.to > slot.from);
        const time = hit.reduce((sum, outage) => sum + Math.min(outage.to, slot.to) - Math.max(outage.from, slot.from), 0);
        if (hit.length) bar.dataset.level = time < Math.min(SHORT, step / 4) ? "short" : "down";
        const isToday = dayOf.format(slot.from) === today;
        const name = step === DAY ? shortDay.format(slot.from) : (isToday ? "" : shortDay.format(slot.from) + ", ") + minute.format(slot.from) + (step === MINUTE ? "" : " to " + minute.format(slot.to));
        bar.dataset.text = name + "\n" + (hit.length ? "Down for " + long(time) + (hit.length > 1 ? ", " + hit.length + " times" : "") : "No outage");
        if (i < all.length / 4) bar.dataset.side = "left";
        if (i >= all.length * .75) bar.dataset.side = "right";
        bar.style.setProperty("--i", i);
        row.append(bar);
    });
    return row;
}

const beginning = () => {
    const step = stepNow();
    if (step === DAY) return Math.min(DAYS, Math.floor((Date.now() - since) / DAY)) + " days ago";
    return dayOf.format(since) === dayOf.format(Date.now()) ? minute.format(since) : shortDay.format(since);
};

// Percent say nothing on the first day: five minutes of an hour look like a catastrophe
function share(list) {
    const start = Math.max(since, Date.now() - DAYS * DAY);
    const down = list.reduce((sum, outage) => sum + Math.max(0, outage.to - Math.max(start, outage.from)), 0);
    if (!down) return Date.now() - start < DAY ? "Never down" : "100 % uptime";
    if (Date.now() - start < DAY) return long(down) + " down";
    const up = 100 * (1 - down / (Date.now() - start));
    return (Math.floor(up * 1000) / 1000).toFixed(3) + " % uptime";       // never rounded up to 100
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
    else if (down.length) {
        // One thing by its own name, more of them by their boxes
        const names = [...new Set(down.map(service => down.length === 1 ? nameOf(service.id) : groupOf(service.id).name))];
        state = "down";
        text = names.length > 2 ? names.length + " things are down" : names.join(" and ") + (names.length > 1 || /^(Leader|Mine|Games|Events)/.test(names[0]) ? " are down" : " is down");
    }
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
    const key = JSON.stringify([unsure, services, list, since, Boolean(unreachable), since && Math.floor(Date.now() / Math.min(stepNow(), HOUR)), list.some(outage => !outage.to) && Math.floor(Date.now() / 1000)]);
    if (key === drawn) return;
    $("services").classList.toggle("fresh", !drawn);
    drawn = key;

    $("services").replaceChildren(...(services.length && since ? GROUPS : []).map(group => {
        const mine = events(list.filter(outage => outage.service === "everything" || groupOf(outage.service) === group), 2000);
        const downParts = down.filter(service => groupOf(service.id) === group).map(service => nameOf(service.id));
        const isDown = unreachable || downParts.length;
        const box = el("div", "service" + (unsure ? " is-unsure" : isDown ? " is-down" : ""));
        const top = el("div", "top");
        const mark = el("span", "mark");
        mark.append(unsure ? "?" : icon(isDown ? CROSS : TICK));
        top.append(el("strong", "", group.name), mark);
        const range = el("div", "range");
        const isPart = !unreachable && downParts.length && (downParts.length > 1 || downParts[0] !== group.name);
        const text = !unsure && isPart ? [...new Set(downParts)].join(", ") + (downParts.length > 1 ? " are down" : " is down") : !unsure && isDown ? "Down" : share(mine);
        range.append(el("span", "", beginning()), el("i"), el("span", "says", text), el("i"), el("span", "", stepNow() === DAY ? "Today" : "Now"));
        box.append(top, bars(mine), range);
        return box;
    }));

    $("outages-title").hidden = !services.length;
    const recent = events(list, TOGETHER).filter(event => Date.now() - event.to < DAYS * 86400000);
    const byDay = Map.groupBy(recent, event => dayOf.format(event.from));
    $("outages").replaceChildren(...(recent.length || !services.length ? [...byDay].map(([, items]) => {
        const day = el("div", "day");
        day.append(el("h3", "", dayName.format(items[0].from)));
        for (const event of items) {
            const line = el("div", "outage" + (event.open ? " is-open" : ""));
            const time = el("time", "", clock.format(event.from) + (event.open ? "" : " to " + clock.format(event.to)));
            time.dateTime = new Date(event.from).toISOString();
            const names = event.ids.has("everything") ? ["Everything"] : [...new Set([...event.ids].map(nameOf))];
            line.append(time, el("span", "", names.join(", ")), el("span", "", (event.open ? "for " : "") + long(event.to - event.from)));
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
