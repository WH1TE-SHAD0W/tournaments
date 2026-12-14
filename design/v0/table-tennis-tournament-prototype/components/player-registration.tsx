"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, ShieldCheck, Table2, Trophy } from "lucide-react"
import { ageDivisionFor, players } from "@/lib/mock-data"
import { getTournamentSnapshot } from "@/lib/tournament-store"

const registeredNames = new Set(players.map((player) => `${player.firstName} ${player.lastName}`.toLocaleLowerCase()))

export function PlayerRegistration() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [age, setAge] = useState("")
  const [sex, setSex] = useState("")
  const [errors, setErrors] = useState<{ name?: string; age?: string; sex?: string }>({})
  const [duplicateWarning, setDuplicateWarning] = useState(false)

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextErrors: typeof errors = {}
    const cleanName = name.trim().replace(/\s+/g, " ")
    const numericAge = Number(age)
    if (cleanName.split(" ").length < 2 || cleanName.length < 3) nextErrors.name = "Zadajte meno a priezvisko."
    if (!age || !Number.isInteger(numericAge) || numericAge < 8 || numericAge > 99) nextErrors.age = "Zadajte vek od 8 do 99 rokov."
    if (!sex) nextErrors.sex = "Vyberte možnosť."
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    if (registeredNames.has(cleanName.toLocaleLowerCase()) && !duplicateWarning) {
      setDuplicateWarning(true)
      return
    }

    const division = ageDivisionFor(numericAge, getTournamentSnapshot().ageBands)
    const group = "Group A"
    const playerId = `P${Date.now().toString(36).slice(-6).toUpperCase()}`
    const params = new URLSearchParams({ name: cleanName, division, group })
    router.push(`/register/confirmation/${playerId}?${params.toString()}`)
  }

  return (
    <main className="player-flow-shell">
      <header className="player-flow-header">
        <Link className="brand" href="/" aria-label="Domovská stránka turnaja Rally"><span className="brand-mark"><span /><span /><span /></span><span>RALLY<span className="brand-period">.</span></span></Link>
        <div className="register-top-label"><span className="register-live-dot" /> REGISTRÁCIA HRÁČA</div>
        <Link className="register-back-link" href="/"><ArrowLeft /> Živý turnaj</Link>
      </header>
      <div className="registration-layout">
        <section className="registration-intro">
          <div className="registration-edition"><span>RIVERSIDE OPEN</span><span className="registration-edition-rule" />2026</div>
          <p className="player-eyebrow">TVOJ DEŇ. TVOJA HRA.</p>
          <h1>Každý bod<br /><span>sa počíta.</span></h1>
          <p className="registration-description">Prihlás sa do turnaja, zisti svoju skupinu a maj prehľad o ďalšom zápase.</p>
          <div className="registration-fact-list">
            <div className="registration-fact"><span className="registration-fact-icon"><Trophy /></span><div><strong>Rýchla registrácia</strong><span>Tri údaje a si v žrebe.</span></div></div>
            <div className="registration-fact"><span className="registration-fact-icon"><Table2 /></span><div><strong>Osobná karta hráča</strong><span>Rozpis, poradie a výzvy na stôl.</span></div></div>
          </div>
          <div className="registration-graphic" aria-hidden="true"><span className="graphic-court-line" /><span className="graphic-net" /><span className="graphic-ball" /></div>
          <span className="registration-vertical-label">MESTSKÁ SÉRIA <span>—</span> BROOKLYN, NY</span>
        </section>

        <section className="registration-form-wrap">
          <div className="registration-form-heading"><span className="registration-step">OTVORENÝ ŽREB <span>·</span> PRIHLÁŠKA HRÁČA</span><h2>Prihlás sa do turnaja</h2><p>Zadaj meno, ktoré chceš počuť pri stole.</p></div>
          <form className="player-registration-form" onSubmit={submit} noValidate>
            <div className="player-form-field">
              <label htmlFor="player-name">Meno a priezvisko <span>POVINNÉ</span></label>
              <input id="player-name" name="name" autoComplete="name" placeholder="napr. Jakub Kováč" value={name} onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: undefined })); setDuplicateWarning(false) }} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? "player-name-error" : "player-name-hint"} />
              {errors.name ? <span className="field-error" id="player-name-error">{errors.name}</span> : <span className="field-hint" id="player-name-hint">Meno a priezvisko</span>}
            </div>
            <div className="registration-form-row">
              <div className="player-form-field">
                <label htmlFor="player-age">Vek <span>POVINNÉ</span></label>
                <input id="player-age" name="age" inputMode="numeric" type="number" min="8" max="99" placeholder="18" value={age} onChange={(event) => { setAge(event.target.value); setErrors((current) => ({ ...current, age: undefined })) }} aria-invalid={Boolean(errors.age)} aria-describedby={errors.age ? "player-age-error" : "player-age-hint"} />
                {errors.age ? <span className="field-error" id="player-age-error">{errors.age}</span> : <span className="field-hint" id="player-age-hint">Rokov</span>}
              </div>
              <div className="player-form-field">
                <label htmlFor="player-sex">Pohlavie <span>POVINNÉ</span></label>
                <div className="player-select-wrap"><select id="player-sex" name="sex" value={sex} onChange={(event) => { setSex(event.target.value); setErrors((current) => ({ ...current, sex: undefined })) }} aria-invalid={Boolean(errors.sex)} aria-describedby={errors.sex ? "player-sex-error" : undefined}><option value="" disabled>Vyber</option><option value="Žena">Žena</option><option value="Muž">Muž</option><option value="Neuvádza">Neuvádzať</option></select><ChevronDown /></div>
                {errors.sex && <span className="field-error" id="player-sex-error">{errors.sex}</span>}
              </div>
            </div>
            {duplicateWarning && <div className="duplicate-warning" role="alert"><AlertTriangle /><div><strong>Hráč s týmto menom už je v zozname</strong><span>Ak ide o inú osobu s rovnakým menom, môžeš pokračovať.</span></div><button type="button" aria-label="Zavrieť upozornenie" onClick={() => setDuplicateWarning(false)}>×</button></div>}
            <button className="registration-submit" type="submit">{duplicateWarning ? <><Check /> Pokračovať aj tak</> : <>Prihlásiť do žrebu <ArrowRight /></>}</button>
          </form>
          <div className="registration-security-note"><ShieldCheck /><span>Údaje sa použijú iba v tomto prototype turnaja.</span></div>
          <div className="registration-form-foot"><span><CircleHelp /> Potrebuješ pomoc? Spýtaj sa pri registrácii.</span><span>RIVERSIDE OPEN · 2026</span></div>
        </section>
      </div>
      <footer className="player-flow-footer"><span>RALLY<span className="brand-period">.</span> TURNAJOVÁ SÉRIA</span><span>VEĽA ŠŤASTIA PRI STOLE.</span></footer>
    </main>
  )
}
