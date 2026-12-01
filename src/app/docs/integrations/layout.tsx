import { PublicSiteFooter, PublicSiteNav } from "@/components/public-site-chrome";
import { DocsBackToTop } from "@/features/docs/docs-back-to-top";
import { DocsSidebar } from "@/features/docs/docs-sidebar";
import landing from "@/app/landing.module.css";
import styles from "./docs.module.css";

/**
 * Shared frame for every integration doc page: a full-height left sidebar (logo + doc links), a top bar with
 * Docs / Pricing / Login, the doc itself, the public footer and a back-to-top button. The top bar, doc and footer
 * share one content width, so the doc ends right under the Login button.
 */
export default function DocsIntegrationsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={landing.page}>
      <div className={styles.shell}>
        <aside className={styles.sidebar}>
          <DocsSidebar />
        </aside>
        <header className={styles.topbar}>
          <div className={`${styles.container} ${styles.topbarInner}`}>
            <PublicSiteNav />
          </div>
        </header>
        <main className={styles.main}>
          <div className={styles.container}>{children}</div>
        </main>
        <div className={styles.footer}>
          <div className={styles.container}>
            <PublicSiteFooter />
          </div>
        </div>
      </div>
      <DocsBackToTop />
    </div>
  );
}
