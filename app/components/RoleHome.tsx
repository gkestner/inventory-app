import Link from "next/link";
import type { ReactNode } from "react";
import type { RoleHomeAction } from "@/app/lib/role-workspaces";
import styles from "./role-home.module.css";

const icons: Record<RoleHomeAction["icon"], ReactNode> = {
  list: <><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 9h6m-6 4h6m-6 4h4"/></>,
  box: <><path d="M3 7 12 3l9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4m-9 4v10M8 5l9 4"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  truck: <><path d="M2 6h12v11H2zm12 4h4l3 4v3h-7"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></>,
  tools: <path d="M14 6a4 4 0 0 0-5 5L4 16a2.8 2.8 0 0 0 4 4l5-5a4 4 0 0 0 5-5l-3 2-3-3z"/>,
  shield: <><path d="m12 3 7 3v6c0 4-4 7-7 9-3-2-7-5-7-9V6z"/><path d="m9 12 2 2 4-4"/></>,
  temperature: <path d="M10 14V6a2 2 0 1 1 4 0v8a4 4 0 1 1-4 0Zm2-4v7"/>,
};

export default function RoleHome({ title, intro, actions, variant, backHref }: {
  title: string;
  intro: string;
  actions: RoleHomeAction[];
  variant: "office" | "store";
  backHref?: string;
}) {
  return (
    <main className={styles.workspace} data-workspace={variant}>
      {backHref ? <Link href={backHref} className={styles.back}>← Store Workspace</Link> : null}
      <header className={styles.hero}>
        <p className={styles.eyebrow}>Success Plus</p>
        <h1>{title}</h1>
        <p>{intro}</p>
      </header>
      <section aria-labelledby="workspace-tools">
        <h2 id="workspace-tools" className={styles.sectionTitle}>Quick actions</h2>
        <ul className={styles.grid}>
          {actions.map((action) => (
            <li key={action.href}>
              <Link href={action.href} className={styles.tile} data-primary={action.primary ? "true" : undefined} prefetch={false}>
                <span className={styles.icon}>
                  <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[action.icon]}</svg>
                </span>
                <span className={styles.tileBody}>
                  <strong>{action.label}</strong>
                  <span>{action.detail}</span>
                </span>
                <span className={styles.arrow} aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
