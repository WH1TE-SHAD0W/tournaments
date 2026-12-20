import { BRAND_LOGO_PATHS, BRAND_LOGO_VIEWBOX } from './brand-logo';

/** The Choppa logo, sized by the caller's class (see `brand-logo.ts`). Decorative: the link around it carries the name. */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={BRAND_LOGO_VIEWBOX} aria-hidden="true" focusable="false" data-brand-logo="">
      {BRAND_LOGO_PATHS.map((path) => (
        <path key={path.fill} fill={path.fill} d={path.d} />
      ))}
    </svg>
  );
}
