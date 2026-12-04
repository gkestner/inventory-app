"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { AdminTool } from "./admin-tool-catalog";
import { filterAdminTools } from "./admin-tool-search";
import styles from "./admin-home.module.css";

export default function AdminToolDirectory({ tools, initialQuery }: { tools: AdminTool[]; initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const search = useRef<HTMLInputElement>(null);
  const matches = filterAdminTools(tools, query);
  const groups = Array.from(new Set(matches.map(({ group }) => group)));

  return (
    <section id="all-tools" className={styles.directory} aria-labelledby="all-tools-title">
      <div className={styles.sectionHeading}>
        <h2 id="all-tools-title">All Tools</h2>
        <p>Search the tools available to your account.</p>
      </div>
      <form method="get" action="/admin#all-tools" role="search" aria-label="Find admin tools" className={styles.searchForm}>
        <label htmlFor="admin-tool-search">Find a tool</label>
        <div className={styles.searchRow}>
          <input
            id="admin-tool-search" ref={search} type="search" name="tool" placeholder="Try receiving, invoices, or reports"
            maxLength={100} value={query} onChange={(event) => setQuery(event.target.value)}
            aria-controls="admin-tool-results"
          />
          <button type="submit">Search</button>
          {query && <button type="button" onClick={() => { setQuery(""); search.current?.focus(); }}>Clear</button>}
        </div>
      </form>
      <p className={styles.resultCount} role="status" aria-live="polite">
        {matches.length} {matches.length === 1 ? "tool" : "tools"}{query.trim() ? " match your search" : " available"}
      </p>
      <div id="admin-tool-results">
        {groups.map((group) => (
          <section key={group} className={styles.toolGroup} aria-label={group}>
            <h3>{group}</h3>
            <ul className={styles.toolList}>
              {matches.filter((tool) => tool.group === group).map((tool) => (
                <li key={tool.href}>
                  <Link href={tool.href} prefetch={false} className={styles.toolLink}>
                    <strong>{tool.title}</strong>
                    <span>{tool.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!matches.length && <p className={styles.empty}>No matching tools. Try a shorter term or clear the search.</p>}
      </div>
    </section>
  );
}
