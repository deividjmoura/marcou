"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "../social.module.css";

const LINKS = [
  { href: "/social", label: "Descobrir", match: (path: string) => path === "/social" || path.startsWith("/social/post") || path.startsWith("/social/p/") },
  { href: "/social/novo", label: "Publicar", match: (path: string) => path.startsWith("/social/novo") },
  { href: "/painel", label: "Painel", match: (path: string) => path.startsWith("/painel") },
] as const;

export function SocialNav() {
  const pathname = usePathname() ?? "/social";

  return (
    <nav className={styles.topnav} aria-label="Navegação do Marcou Social">
      {LINKS.map((link) => {
        const active = link.match(pathname);
        return (
          <Link
            key={link.href}
            href={link.href}
            className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
            aria-current={active ? "page" : undefined}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
