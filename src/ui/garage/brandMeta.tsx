import * as ContentModule from '../../content';
import type { IBrandSpec, IChassisSchema, PropulsionType } from '../../core/types';

export const PHASE_1_FALLBACK_BRANDS: IBrandSpec[] = [
  {
    id: 'takeda',
    name: 'Takeda',
    accentHex: '#DC2626',
    primaryHex: '#DC2626',
    country: 'Japan',
    tagline: 'Unbreakable Diesel & Utility Engineering',
    activePhase: 1,
  },
  {
    id: 'hinode',
    name: 'Hinode',
    accentHex: '#E11D48',
    primaryHex: '#E11D48',
    country: 'Japan',
    tagline: 'High-Revving Precision Front-Drive',
    activePhase: 1,
  },
  {
    id: 'mitsuru',
    name: 'Mitsuru',
    accentHex: '#B91C1C',
    primaryHex: '#B91C1C',
    country: 'Japan',
    tagline: 'Rally-Bred Turbo AWD Dynamics',
    activePhase: 1,
  },
  {
    id: 'bmk',
    name: 'BMK',
    accentHex: '#1D6FD8',
    primaryHex: '#1D6FD8',
    country: 'Germany',
    tagline: '48V Mild-Hybrid Autobahn Balance',
    activePhase: 1,
  },
  {
    id: 'valenti',
    name: 'Scuderia Valenti',
    accentHex: '#EF4444',
    primaryHex: '#EF4444',
    country: 'Italy',
    tagline: 'Mid-Engine Twin-Turbo Maranello Spirit',
    activePhase: 1,
  },
];

export interface IActiveBrandGroup {
  brand: IBrandSpec;
  models: IChassisSchema[];
}

/**
 * Returns ONLY active Phase 1 brands that actually have at least 1 model in `CHASSIS_CATALOG`.
 * Zero dead tiles! Works both with `@catalog-core`'s `BRANDS_CATALOG` export and fallback metadata.
 */
export function getActiveShowroomBrands(chassisList: IChassisSchema[]): IActiveBrandGroup[] {
  const mod = ContentModule as unknown as {
    ACTIVE_BRANDS?: IBrandSpec[];
    BRANDS_CATALOG?: IBrandSpec[];
  };
  const exportedBrands = mod.ACTIVE_BRANDS ?? mod.BRANDS_CATALOG;
  const brandPool: IBrandSpec[] =
    Array.isArray(exportedBrands) && exportedBrands.length > 0
      ? exportedBrands
      : PHASE_1_FALLBACK_BRANDS;

  const brandById = new Map<string, IBrandSpec>(brandPool.map((b) => [b.id, b]));
  const grouped = new Map<string, IChassisSchema[]>();

  for (const ch of chassisList) {
    const bId = ch.brandId ?? 'modulus';
    const list = grouped.get(bId) ?? [];
    list.push(ch);
    grouped.set(bId, list);
  }

  const results: IActiveBrandGroup[] = [];
  for (const [brandId, models] of grouped.entries()) {
    if (models.length === 0) continue;
    const spec = brandById.get(brandId);
    if (spec && spec.activePhase !== 1) continue;
    results.push({
      brand: spec ?? {
        id: brandId,
        name: brandId === 'modulus' ? 'Modulus Works' : brandId.replace(/_/g, ' '),
        accentHex: models[0].accentColorHex || '#00F0FF',
        primaryHex: models[0].primaryColorHex || '#00F0FF',
        activePhase: 1,
      },
      models,
    });
  }

  return results;
}

export function propulsionLabel(propulsion?: PropulsionType): string {
  if (propulsion === 'diesel') return 'Diesel';
  if (propulsion === 'mild_hybrid_48v') return '48V Hybrid';
  return 'Gasoline';
}

export function BrandBadgeSvg({
  brandId,
  accentHex,
  className = 'h-6 w-6',
}: {
  brandId: string;
  accentHex: string;
  className?: string;
}) {
  switch (brandId) {
    case 'takeda':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <ellipse cx="16" cy="16" rx="13" ry="9" fill="none" stroke={accentHex} strokeWidth="2.2" />
          <ellipse cx="16" cy="16" rx="5" ry="8.5" fill="none" stroke={accentHex} strokeWidth="1.8" />
          <ellipse cx="16" cy="12" rx="9" ry="3" fill="none" stroke="#F8FAFC" strokeWidth="1.6" />
        </svg>
      );
    case 'hinode':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <rect x="4" y="5" width="24" height="22" rx="5" fill="none" stroke={accentHex} strokeWidth="2.2" />
          <path d="M10 9 L12 23 M22 9 L20 23 M11 16 L21 16" stroke="#F8FAFC" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'mitsuru':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <polygon points="16,4 20.5,13 16,17 11.5,13" fill={accentHex} />
          <polygon points="16,17 25,18 28,25 19,25" fill={accentHex} />
          <polygon points="16,17 7,18 4,25 13,25" fill={accentHex} />
        </svg>
      );
    case 'bmk':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <circle cx="16" cy="16" r="12.5" fill="#0B1220" stroke="#94A3B8" strokeWidth="2" />
          <path d="M16 16 L16 6 A10 10 0 0 1 26 16 Z" fill={accentHex} />
          <path d="M16 16 L16 26 A10 10 0 0 1 6 16 Z" fill={accentHex} />
          <path d="M16 16 L6 16 A10 10 0 0 1 16 6 Z" fill="#E2E8F0" />
          <path d="M16 16 L26 16 A10 10 0 0 1 16 26 Z" fill="#E2E8F0" />
        </svg>
      );
    case 'valenti':
    case 'scuderia_valenti':
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <path d="M7 5 H25 V17 C25 23 16 28 16 28 C16 28 7 23 7 17 Z" fill="#FACC15" stroke={accentHex} strokeWidth="2" />
          <path d="M11 10 L21 10 L16 22 Z" fill="#0F172A" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
          <polygon points="16,3 28,10 28,22 16,29 4,22 4,10" fill="none" stroke={accentHex} strokeWidth="2.2" />
          <circle cx="16" cy="16" r="4" fill={accentHex} />
        </svg>
      );
  }
}
