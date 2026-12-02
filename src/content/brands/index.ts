import brandsData from './brands.json';
import type { IBrandSpec } from '../../core/types';

export const BRANDS_CATALOG: IBrandSpec[] = brandsData as IBrandSpec[];

export const ACTIVE_BRANDS: IBrandSpec[] = BRANDS_CATALOG.filter((b) => b.activePhase === 1);

export const BRANDS_BY_ID = new Map<string, IBrandSpec>(
  BRANDS_CATALOG.map((brand) => [brand.id, brand])
);
