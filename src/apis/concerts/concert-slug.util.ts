import type { Repository } from 'typeorm';
import { formatEasternDateTime } from '../../common/concert-time';
import type { Concert } from './entities/concert.entity';

export const CONCERT_SLUG_MAX_LENGTH = 180;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isConcertUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function normalizeSlugSegment(value: string): string {
  const normalized = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'show';
}

export function buildConcertSlugBase(
  title: string,
  startsAt: Date | string,
  maxLength = CONCERT_SLUG_MAX_LENGTH,
): string {
  const parsedDate = startsAt instanceof Date ? startsAt : new Date(startsAt);
  const easternDateTime = Number.isNaN(parsedDate.getTime())
    ? ''
    : formatEasternDateTime(parsedDate);
  const datePrefix = easternDateTime ? easternDateTime.slice(0, 10) : 'show';
  const titleSegment = normalizeSlugSegment(title || '');
  const raw = `${datePrefix}-${titleSegment}`;
  if (raw.length <= maxLength) {
    return raw;
  }
  const truncated = raw.slice(0, maxLength).replace(/-+$/g, '');
  return truncated || datePrefix.slice(0, maxLength);
}

export function resolveUniqueConcertSlug(
  baseSlug: string,
  existingSlugs: Iterable<string>,
  maxLength = CONCERT_SLUG_MAX_LENGTH,
): string {
  const taken = new Set<string>();
  for (const slug of existingSlugs) {
    if (slug) {
      taken.add(slug);
    }
  }

  const normalizedBase = baseSlug.slice(0, maxLength).replace(/-+$/g, '');
  if (!taken.has(normalizedBase)) {
    return normalizedBase;
  }

  let counter = 2;
  while (true) {
    const suffix = `-${counter}`;
    const maxPrefixLength = Math.max(1, maxLength - suffix.length);
    const prefix = normalizedBase.slice(0, maxPrefixLength).replace(/-+$/g, '');
    const candidate = `${prefix}${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
}

export async function generateUniqueConcertSlug(
  concertRepository:
    | Pick<Repository<Concert>, 'createQueryBuilder'>
    | undefined
    | null,
  title: string,
  startsAt: Date | string,
  excludeConcertId?: string,
): Promise<string> {
  const baseSlug = buildConcertSlugBase(title, startsAt);
  if (
    !concertRepository ||
    typeof concertRepository.createQueryBuilder !== 'function'
  ) {
    return baseSlug;
  }

  const prefixAnchor =
    baseSlug.length > CONCERT_SLUG_MAX_LENGTH - 12
      ? `${baseSlug.slice(0, CONCERT_SLUG_MAX_LENGTH - 12)}%`
      : `${baseSlug}-%`;

  const qb = concertRepository.createQueryBuilder('concert');
  if (
    !qb ||
    typeof qb.select !== 'function' ||
    typeof qb.where !== 'function' ||
    typeof qb.getMany !== 'function'
  ) {
    return baseSlug;
  }

  qb.select(['concert.slug']).where(
    '(concert.slug = :baseSlug OR concert.slug LIKE :prefix)',
    {
      baseSlug,
      prefix: prefixAnchor,
    },
  );

  if (excludeConcertId) {
    qb.andWhere('concert.id != :excludeConcertId', { excludeConcertId });
  }

  const matches = await qb.getMany();
  const existingSlugs = Array.isArray(matches)
    ? matches
        .map((item) => item?.slug)
        .filter((slug): slug is string => Boolean(slug))
    : [];

  return resolveUniqueConcertSlug(baseSlug, existingSlugs);
}
