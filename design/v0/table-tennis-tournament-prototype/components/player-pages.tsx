"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { QRCodeSVG } from "qrcode.react"
import { ArrowLeft, ArrowRight, Check, ChevronRight, Clock3, Copy, MapPin, QrCode, Trophy } from "lucide-react"
import { divisionLabel, groupLabel, groups, matches, publicName, type Division } from "@/lib/mock-data"

type PlayerInfo = { id: string; name: string; division: Division; group: string }

export function RegistrationConfirmation({ player }: { player: PlayerInfo }) {
  const [personalUrl, setPersonalUrl] = useState("")
  const [copied, setCopied] = useState(false)
  const path = useMemo(() => {
    const query = new URLSearchParams({ name: player.name, division: player.division, group: player.group })
    return `/player/${encodeURIComponent(player.id)}?${query.toString()}`
  }, [player])

  useEffect(() => setPersonalUrl(`${window.location.origin}${path}`), [path])

  const copyLink = async () => {
    if (!personalUrl) return
    try {
      await navigator.clipboard.writeText(personalUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      setCopied(false)
    }
  }

  return (
    <main className="player-flow-shell confirmation-shell">
      <header className="player-flow-header"><Link className="brand" href="/" aria-label="Domovská stránka turnaja Rally"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></Link><div className="register-top-label"><span className="registration-complete-mark"><Check /></span> REGISTRÁCIA POTVRDENÁ</div><Link className="register-back-link" href="/register"><ArrowLeft /> Späť</Link></header>
      <div className="confirmation-layout">
        <section className="confirmation-message"><span className="confirmation-check"><Check /></span><p className="player-eyebrow">SI V ŽREBE</p><h1>Vitaj na<br /><span>turnaji, {player.name.split(" ")[0]}.</span></h1><p className="confirmation-copy">Tvoja prihláška na turnaj Riverside Open je potvrdená. Ulož si kartu hráča — nájdeš na nej skupinu, zápasy aj výzvy na stôl.</p><div className="confirmation-assignment"><div><span>KATEGÓRIA</span><strong>{divisionLabel(player.division)}</strong></div><i /><div><span>SKUPINA</span><strong>{groupLabel(player.group)}</strong></div><i /><div><span>ID HRÁČA</span><strong>{player.id}</strong></div></div><Link className="confirmation-profile-link" href={path}>Otvoriť kartu hráča <ArrowRight /></Link><Link className="confirmation-dashboard-link" href="/">Späť na živý prehľad</Link></section>
        <section className="player-qr-card"><div className="qr-card-top"><div><span className="registration-step">TVOJA HRÁČSKA KARTA</span><h2>Ulož si svoju kartu</h2></div><span className="qr-icon"><QrCode /></span></div><div className="qr-code-frame">{personalUrl ? <QRCodeSVG value={personalUrl} size={190} level="M" marginSize={2} bgColor="#FFFFFF" fgColor="#0B0B10" title={`QR kód hráčskej karty: ${player.name}`} /> : <div className="qr-loading">Pripravuje sa QR kód</div>}</div><div className="qr-scan-label"><span />NASKENUJ QR KÓD A OTVOR HRÁČSKU KARTU</div><div className="qr-link-row"><div className="qr-link-copy"><span>OSOBNÝ ODKAZ</span><code>{personalUrl || "Pripravuje sa odkaz…"}</code></div><button onClick={copyLink} aria-label={copied ? "Odkaz skopírovaný" : "Skopírovať osobný odkaz"}>{copied ? <Check /> : <Copy />}</button></div>{copied && <p className="copied-message" role="status">Odkaz na kartu je skopírovaný</p>}<p className="qr-card-note">Ulož si odkaz. Aktuálne informácie o zápasoch nájdeš na tejto karte.</p></section>
      </div>
      <footer className="player-flow-footer"><span>RALLY<span className="brand-period">.</span> TURNAJOVÁ SÉRIA</span><span>RIVERSIDE OPEN · BRATISLAVA</span></footer>
    </main>
  )
}

export function PlayerProfile({ player }: { player: PlayerInfo }) {
  const [copied, setCopied] = useState(false)
  const group = groups.find((item) => item.division === player.division && item.name === player.group) ?? groups[0]
  const fixtures = [
    { id: "FX-01", phase: "3. KOLO · SKUPINOVÁ FÁZA", opponent: "Zatiaľ neurčený hráč · postupujúci zo skupiny", time: "10:27", table: 4, status: "VYZVANÝ" },
    { id: "FX-02", phase: "4. KOLO · SKUPINOVÁ FÁZA", opponent: "Zatiaľ neurčený hráč · postupujúci zo skupiny", time: "11:15", table: 2, status: "NASLEDUJE" },
    { id: "FX-03", phase: "2. KOLO · SKUPINOVÁ FÁZA", opponent: "Jakub K.", time: "09:42", table: 4, status: "KONIEC · V 3–1" },
  ]
  const playerInitials = player.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
  const playerLink = typeof window === "undefined" ? "" : window.location.href

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(playerLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      setCopied(false)
    }
  }

  return (
    <main className="player-flow-shell profile-shell">
      <header className="player-flow-header"><Link className="brand" href="/" aria-label="Domovská stránka turnaja Rally"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></Link><div className="register-top-label"><span className="register-live-dot" /> RIVERSIDE OPEN · 1. DEŇ</div><Link className="register-back-link" href="/"><ArrowLeft /> Živý turnaj</Link></header>
      <div className="player-profile-content">
        <div className="profile-breadcrumb"><Link href="/">Riverside Open</Link><ChevronRight /><span>Karta hráča</span></div>
        <section className="player-identity-card"><div className="player-identity-main"><div className="player-avatar">{playerInitials}</div><div><span className="player-eyebrow">KARTA HRÁČA <span>·</span> {player.id}</span><h1>{player.name}</h1><div className="player-identity-meta"><span>{divisionLabel(player.division)} · {groupLabel(player.group)}</span><i /><span>Nasadenie 04</span></div></div></div><button className="profile-share-button" onClick={copyLink}>{copied ? <Check /> : <Copy />}{copied ? "Skopírované" : "Zdieľať kartu"}</button></section>
        <section className="called-match-banner" aria-label="Tvoj zápas bol vyhlásený"><div className="called-banner-icon"><MapPin /></div><div className="called-banner-copy"><span>TVÔJ ZÁPAS JE VYHLÁSENÝ</span><strong>Stôl 4</strong><small>Vyber sa k stolu · Riverside hala</small></div><div className="called-banner-time"><span>3. KOLO</span><strong>10:27 <small>hod.</small></strong><span>SKUPINOVÁ FÁZA</span></div><span className="called-banner-pulse" /></section>
        <div className="player-profile-grid">
          <section className="player-profile-panel standing-panel"><div className="profile-panel-head"><div><span className="registration-step">{groupLabel(player.group).toUpperCase()} · {divisionLabel(player.division).toUpperCase()}</span><h2>Poradie v skupine</h2></div><span className="standing-live-pill"><span />NAŽIVO</span></div><div className="personal-standing-summary"><div className="standing-rank">04<small>PORADIE</small></div><div className="standing-record"><strong>0–0</strong><span>VÝHRY / PREHRY</span></div><div className="standing-points"><strong>0</strong><span>BODY</span></div></div><div className="profile-standings-table"><div className="profile-standing-header"><span>HRÁČ</span><span>V–P</span><span>BODY</span></div>{group.standings.slice(0, 3).map((row, index) => <div className="profile-standing-row" key={row.player.id}><span className="profile-standing-name"><b>{String(index + 1).padStart(2, "0")}</b>{publicName(row.player.id)}</span><span>{row.wins}–{row.losses}</span><strong>{row.points}</strong></div>)}<div className="profile-standing-row you-standing"><span className="profile-standing-name"><b>04</b><span>{player.name}<em>TY</em></span></span><span>0–0</span><strong>0</strong></div></div><div className="standing-note"><Trophy />Prví dvaja postupujú do play-off</div></section>
          <section className="player-profile-panel fixtures-panel"><div className="profile-panel-head"><div><span className="registration-step">TVOJ ROZPIS</span><h2>Zápasy</h2></div><span className="fixture-count">03 ZÁPASY</span></div><div className="fixture-list">{fixtures.map((fixture, index) => <article className={`fixture-item ${index === 0 ? "fixture-called" : ""}`} key={fixture.id}><div className="fixture-time"><span>{fixture.time}</span><small>hod.</small></div><div className="fixture-details"><span className="fixture-phase">{fixture.phase}</span><strong>proti {fixture.opponent}</strong><span className="fixture-table">STÔL {String(fixture.table).padStart(2, "0")}</span></div><span className={`fixture-status ${index === 0 ? "fixture-status-called" : ""}`}>{fixture.status}</span></article>)}</div><div className="fixture-footer"><Clock3 /><span>Po vyhlásení zápasu sa presuň k svojmu stolu.</span></div></section>
        </div>
        <section className="player-next-step"><span className="next-step-icon"><QrCode /></span><div><strong>Maj kartu hráča poruke</strong><span>Osobný odkaz ti ukáže aktuálny žreb a zápasy.</span></div><Link href={`/register/confirmation/${encodeURIComponent(player.id)}?name=${encodeURIComponent(player.name)}&division=${encodeURIComponent(player.division)}&group=${encodeURIComponent(player.group)}`}>Zobraziť QR kartu <ChevronRight /></Link></section>
      </div>
      <footer className="player-flow-footer"><span>RALLY<span className="brand-period">.</span> TURNAJOVÁ SÉRIA</span><span><span className="profile-sync-dot" /> VŠETKO AKTUÁLNE</span></footer>
    </main>
  )
}
