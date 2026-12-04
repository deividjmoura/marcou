import Link from "next/link";
import styles from "../social.module.css";
import { FEED_FILTER_LABELS, FEED_FILTERS, type FeedFilter } from "@/lib/social/feed";
import type { SocialFeedCategory } from "@/lib/social/types";

interface FeedFiltersProps {
  filter: FeedFilter;
  category: string | null;
  categories: SocialFeedCategory[];
  basePath?: string;
}

function buildHref(basePath: string, params: { filtro?: string; categoria?: string }): string {
  const search = new URLSearchParams();
  if (params.filtro && params.filtro !== "para_voce") search.set("filtro", params.filtro);
  if (params.categoria) search.set("categoria", params.categoria);
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * Filtros do feed. São links (funcionam sem JavaScript, com histórico e
 * acessíveis por teclado) e o estado vive na URL, não em memória local.
 */
export function FeedFilters({ filter, category, categories, basePath = "/social" }: FeedFiltersProps) {
  return (
    <nav className={styles.chipBar} aria-label="Filtrar publicações">
      {FEED_FILTERS.map((value) => {
        const active = filter === value && !category;
        return (
          <Link
            key={value}
            href={buildHref(basePath, { filtro: value })}
            className={`${styles.chip} ${active ? styles.chipActive : ""}`}
            aria-current={active ? "true" : undefined}
            scroll={false}
          >
            {FEED_FILTER_LABELS[value]}
          </Link>
        );
      })}
      {categories.length > 0 ? (
        <span className={styles.chipSeparator} aria-hidden="true" />
      ) : null}
      {categories.map((entry) => {
        const active = category === entry.slug;
        return (
          <Link
            key={entry.slug}
            href={buildHref(basePath, { filtro: filter, categoria: entry.slug })}
            className={`${styles.chip} ${styles.chipCategory} ${active ? styles.chipActive : ""}`}
            aria-current={active ? "true" : undefined}
            scroll={false}
          >
            {entry.label}
          </Link>
        );
      })}
      {category ? (
        <Link
          href={buildHref(basePath, { filtro: filter })}
          className={`${styles.chip} ${styles.chipClear}`}
          scroll={false}
        >
          Limpar filtro
        </Link>
      ) : null}
    </nav>
  );
}

export function CategoryRail({
  categories,
  activeCategory,
  basePath = "/social",
}: {
  categories: SocialFeedCategory[];
  activeCategory: string | null;
  basePath?: string;
}) {
  return (
    <section className={styles.railCard} aria-labelledby="social-categories-title">
      <h2 className={styles.railTitle} id="social-categories-title">
        Categorias
      </h2>
      <ul className={styles.categoryList}>
        {categories.map((entry) => {
          const active = activeCategory === entry.slug;
          return (
            <li key={entry.slug}>
              <Link
                href={buildHref(basePath, { categoria: active ? undefined : entry.slug })}
                className={styles.categoryLink}
                aria-current={active ? "true" : undefined}
                scroll={false}
              >
                <span>{entry.label}</span>
                <span className={styles.categoryCount} aria-label={`${entry.count} publicações`}>
                  {entry.count}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
