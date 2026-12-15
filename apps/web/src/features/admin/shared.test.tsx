import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Users } from "lucide-react";
import { StatCard, PanelHeading, SetupCheck, EmptyState } from "./shared";

describe("Admin Shared Components", () => {
  it("StatCard renders label, value and meta", () => {
    render(<StatCard label="HRÁČI" value="64" icon={Users} meta="Všetky kategórie" />);
    expect(screen.getByText("HRÁČI")).toBeDefined();
    expect(screen.getByText("64")).toBeDefined();
    expect(screen.getByText("Všetky kategórie")).toBeDefined();
  });

  it("PanelHeading renders eyebrow and title", () => {
    render(<PanelHeading eyebrow="PREHĽAD" title="Aktuálny stav" />);
    expect(screen.getByText("PREHĽAD")).toBeDefined();
    expect(screen.getByText("Aktuálny stav")).toBeDefined();
  });

  it("SetupCheck renders label and detail", () => {
    render(<SetupCheck label="Konfigurácia" title="Test" detail="Všetko je pripravené" />);
    expect(screen.getByText("Konfigurácia")).toBeDefined();
    expect(screen.getByText("Všetko je pripravené")).toBeDefined();
  });

  it("EmptyState renders title and detail", () => {
    render(<EmptyState icon={Users} title="Žiadne položky" detail="Zatiaľ tu nič nie je" />);
    expect(screen.getByText("Žiadne položky")).toBeDefined();
    expect(screen.getByText("Zatiaľ tu nič nie je")).toBeDefined();
  });
});
