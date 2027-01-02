import { text as t, meta as m } from "./content.js";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const f = t.form;
const err = (id) => `<p class="err" id="${id}-err" hidden></p>`;
const field = (id, label, attrs, e = err(id)) => `<div class="field" data-q="${id}"><label for="${id}">${label}</label><input class="in" id="${id}" name="${id}" ${attrs}>${e}</div>`;
const half = (side, pts) => `<g class="${side}" clip-path="url(#c-${side})"><rect class="fill" width="130" height="110" x="-15" y="-5"/></g>${side === "near" ? `<polygon class="ring" points="5.6,48 94.4,48 100,96 0,96" clip-path="url(#c-near)"/>` : ""}<polygon class="line out" points="${pts}"/><polygon class="line in ${side}-l" points="${pts}"/>`;
const FAR = "11,1 89,1 94.4,48 5.6,48", NEAR = "5.6,48 94.4,48 100,96 0,96";

const event = { "@type": "SportsEvent", name: "Zimný turnaj 2026", sport: "Stolný tenis", startDate: m.date, endDate: m.date, location: { "@type": "Place", name: "Mestská športová hala", address: "Mestská športová hala" }, url: "https://turnaje.example/t/zimny-2026" };
const data = { "@context": "https://schema.org", "@type": "WebPage", name: m.title, headline: m.title, description: m.description, url: m.url, inLanguage: "sk", dateModified: m.date, about: event, potentialAction: { "@type": "RegisterAction", name: "Registrácia hráča", target: m.url, object: { "@type": "SportsEvent", name: event.name } } };

// Before the real script is here: a press on the button is remembered and doesn't send the name in the address; a screen that isn't the form doesn't show the form first.
const first = "(function(h){h.className='js';window.early={};addEventListener('submit',function(e){if(!early.ready){e.preventDefault();early.sent=1}});try{var q=new URLSearchParams(location.search).get('demo');if(q===null?localStorage.getItem('odkaz:zimny-2026')&&(!sessionStorage.getItem('rozpisana:zimny-2026')||sessionStorage.getItem('odkaz-otvoreny:zimny-2026')):/nacitane|zatvorena|plno|neznamy/.test(q))h.className='js wait';if(sessionStorage.getItem('nepreslo:zimny-2026'))h.className+=' more'}catch(e){}})(document.documentElement)";

export const page = ({ links }) => `<!doctype html>
<html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${m.title}</title><meta name="description" content="${esc(m.description)}"><meta name="theme-color" content="#dfe7e1"><meta name="robots" content="index,follow"><meta name="format-detection" content="telephone=no"><link rel="canonical" href="${m.url}">
<meta property="og:type" content="website"><meta property="og:locale" content="sk_SK"><meta property="og:title" content="${esc(m.title)}"><meta property="og:description" content="${esc(m.description)}"><meta property="og:url" content="${m.url}"><meta property="og:image" content="${m.url}preview.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(m.imageAlt)}"><meta name="twitter:card" content="summary_large_image">
<script>${first}</script><link rel="icon" href="icon.svg"><link rel="preload" href="fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="fonts/archivo-ext.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="style.css"><script defer src="app.js"></script>
<script type="application/ld+json">${JSON.stringify(data)}</script></head>
<body>
<aside class="demo" aria-label="Ukážka"><details><summary>${t.demo.title}</summary><div>${t.demo.groups.map(([g, o]) => `<p><b>${g}:</b>${Object.entries(o).map(([k, v]) => `<button type="button" data-demo="${k}">${v}</button>`).join("")}</p>`).join("")}</div></details><button type="button" id="restart">${t.demo.restart}</button></aside>
<div id="app" data-view="form" data-near="ring" data-far="green" class="still">
<header class="bar"><b>Zimný turnaj 2026</b><p id="bar">${t.bar}</p></header>
<p class="sr" role="status" id="heard"></p>
<main>
<div class="say"><h1 id="title" tabindex="-1">${f.title}</h1><p id="tell" hidden>${t.done.confirmed.say} <b></b>.</p><p id="lead" data-return="ok">${f.lead}</p><p id="restored" hidden>${f.restored}</p><button type="button" class="text" id="back" hidden>${f.back}</button></div>
<div class="stage" role="group" aria-label="${t.table.label}"><div class="tt">
<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="c-far"><polygon points="${FAR}"/></clipPath><clipPath id="c-near"><polygon points="${NEAR}"/></clipPath></defs><polygon class="shade" points="0,98 100,98 101.5,106 -1.5,106"/>${half("far", FAR)}${half("near", NEAR)}<polygon class="edge" points="0,96 100,96 99.4,101 .6,101"/></svg>
<div class="net" aria-hidden="true"></div>
<div class="on far-t"><span class="lab" id="far-l">${t.table.organiser}</span><b class="nm" id="far-n"></b><span class="sub" id="far-s">${t.table.facts}</span></div>
<div class="on near-t"><span class="lab" id="near-l">${t.table.everyone}</span><b class="nm none" id="near-n">${t.table.name}</b><span class="sub" id="near-s">${t.table.results}</span></div>
<b class="sheet" id="sheet" hidden></b><i class="ball" hidden></i>
</div></div>
<div class="work">
<noscript><p class="note">${t.noscript}</p></noscript>
<form novalidate id="form" autocomplete="on">
${field("name", f.name, 'type="text" autocomplete="name" autocapitalize="words" spellcheck="false" enterkeyhint="next" required')}
<fieldset data-q="public"><legend>${f.public}</legend><div class="seg two"><label><input type="radio" name="public" value="yes" checked><span>${f.yes}</span></label><label class="wide"><input type="radio" name="public" value="no"><span>${f.no}</span></label></div><p class="hint" id="pub-hint">${f.publicYes}</p></fieldset>
<div id="nick-box" hidden>${field("nickname", f.nickname, 'type="text" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="next" required')}</div>
<div class="pair">${field("age", f.age, 'type="text" inputmode="numeric" autocomplete="off" enterkeyhint="next" aria-describedby="age-hint" required', "")}
<fieldset data-q="sex" role="radiogroup" aria-describedby="age-hint" aria-required="true"><legend>${f.sex}</legend><div class="seg">${Object.entries(f.sexes).map(([k, v]) => `<label><input type="radio" name="sex" value="${k}"><span>${v}</span></label>`).join("")}</div></fieldset>${err("age")}${err("sex")}<p class="hint" id="age-hint">${f.ageHint}</p></div>
<div id="parent-box" data-q="parent" hidden><label class="check"><input type="checkbox" id="parent" required><span>${f.parent}</span></label>${err("parent")}</div>
<div id="contacts" hidden><div class="contacts">${field("phone", f.phone, 'type="tel" autocomplete="tel" enterkeyhint="next" aria-describedby="contact-hint"')}${field("email", f.email, 'type="email" autocomplete="email" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next" aria-describedby="contact-hint"')}</div><p class="hint" id="contact-hint">${f.contactHint}</p></div>
<section class="data" aria-labelledby="data-h"><h2 id="data-h">${f.data}</h2><div class="fate"><p class="stays"><b>${f.stays}</b><span id="stays">${f.staysWhat}</span></p><p class="goes"><b>${f.goes}</b><span id="goes">${f.goesWhat}</span></p></div><p class="hint">${f.lookup}</p><a class="lk" href="${links.deletion}" target="_blank" rel="noopener">${f.deletion}<span class="sr">, ${f.newTab}</span></a></section>
<div id="robot" data-state="loading" role="group" aria-label="${f.robot}" tabindex="-1"><p>${t.robot.loading}</p><button type="button" class="btn" hidden>${t.robot.retry}</button></div>
<div id="trouble" tabindex="-1" hidden><h2></h2><p></p></div>
<button class="main" id="send"><span>${f.send}</span></button>
<p class="hint" id="draft">${f.draft}</p>
</form>
<section id="done" hidden><div class="why"><svg class="mini" viewBox="0 0 72 88" aria-hidden="true"><path d="M13 2h46l5 38H8z" fill="#0a5f47" stroke="#fff" stroke-width="2"/><path d="M8 40h56l6 42H2z" fill="#ff7d1f" stroke="#fff" stroke-width="2"/><path d="M2 82h68v4H2z" fill="#063c2d"/><path d="M4 34h64v7H4z" fill="#0d201980"/><path d="M4 33.500h64" stroke="#fff" stroke-width="2"/><path d="M17 48h38l2 23H15z" fill="#fff" stroke="#0d2019" stroke-width="2"/><text x="36" y="64" text-anchor="middle">${t.link.table}</text></svg><div><h2 id="link-h">${t.link.title}</h2><p>${t.link.what}</p></div></div>
<div class="pass"><div class="qr" role="img" aria-label="${t.link.qr}"></div><div class="how"><p id="passing">${t.link.pass}</p><button type="button" class="btn" id="copy">${t.link.copy}</button></div></div>
<a class="url" id="url" target="_blank" rel="noopener"></a>
<p class="hint"><span id="keeps">${t.link.keepsPhone}</span> ${t.link.lost} ${t.link.change}</p>
<button type="button" class="btn" id="next">${t.link.next}</button></section>
<section id="late" hidden><p id="more"></p><div class="acts"><button type="button" class="btn" id="retry">${t.late.again}</button><a class="btn" id="go" href="${links.tournament}"></a></div></section>
</div>
<footer><p>${t.place}</p><a class="lk" href="${links.tournament}">${t.tournamentPage}</a><details class="astext"><summary>${t.plain.label}</summary><p data-plain-summary>${t.plain.body}</p></details></footer>
</main>
<div id="strip" aria-hidden="true"><div><span>${t.table.everyone}</span><p><b class="nm"></b></p></div></div>
<dialog id="ask" aria-labelledby="ask-h"><h2 id="ask-h">${t.ask.title}</h2><p>${t.ask.body}</p><button type="button" class="btn" id="ask-copy">${t.link.copy}</button><button type="button" class="btn" id="ask-go">${t.ask.go}</button><button type="button" class="text" id="ask-stay">${t.ask.stay}</button></dialog>
</div></body></html>`;
