import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StatCard, PanelHeading, SetupCheck, EmptyState } from "./shared";

describe("Admin Shared Components", () => {
  it("StatCard renders label, value and meta", () => {
    const html = renderToStaticMarkup(<StatCard label="HRÁČI" value="64" meta="Všetky kategórie" />);
    expect(html).toContain("HRÁČI");
    expect(html).toContain("64");
    expect(html).toContain("Všetky kategórie");
  });

  it("PanelHeading renders eyebrow and title", () => {
    const html = renderToStaticMarkup(<PanelHeading eyebrow="PREHĽAD" title="Aktuálny stav" />);
    expect(html).toContain("PREHĽAD");
    expect(html).toContain("Aktuálny stav");
  });

  it("SetupCheck renders label and detail", () => {
    const html = renderToStaticMarkup(<SetupCheck label="Konfigurácia" detail="Všetko je pripravené" />);
    expect(html).toContain("Konfigurácia");
    expect(html).toContain("Všetko je pripravené");
  });

  it("EmptyState renders title and detail", () => {
    const html = renderToStaticMarkup(<EmptyState title="Žiadne položky" detail="Zatiaľ tu nič nie je" />);
    expect(html).toContain("Žiadne položky");
    expect(html).toContain("Zatiaľ tu nič nie je");
  });
});
