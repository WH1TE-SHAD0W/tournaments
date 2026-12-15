import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function StatCard({
  label,
  value,
  icon: Icon,
  meta,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  meta: string;
}) {
  return (
    <article className="admin-stat-card">
      <header>
        <span>{label}</span>
        <Icon />
      </header>
      <strong>{value}</strong>
      <small>{meta}</small>
    </article>
  );
}

export function PanelHeading({
  eyebrow,
  title,
  action,
}: {
  eyebrow: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <header className="admin-panel-heading">
      <div>
        <span>{eyebrow}</span>
        <h2>{title}</h2>
      </div>
      {action}
    </header>
  );
}

export function SetupCheck({
  label,
  detail,
}: {
  label: string;
  detail: string;
}) {
  return (
    <div className="admin-setup-check">
      <span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>
      <div>
        <strong>{label}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  detail,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
}) {
  return (
    <div className="admin-empty-state">
      <Icon />
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  );
}
