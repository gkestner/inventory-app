import type { ReactNode } from "react";
import styles from "./live-orders-board.module.css";

type Phase = "ORDERED" | "ARRIVED" | "ADDED_TO_INVENTORY" | "CANCELLED";

const phaseLabels: Record<Phase, string> = {
  ORDERED: "Ordered",
  ARRIVED: "Arrived",
  ADDED_TO_INVENTORY: "Added to inventory",
  CANCELLED: "Cancelled",
};

export function OrderBoardFrame({ controls, header, title, children, empty }: {
  controls: ReactNode;
  header: ReactNode;
  title: string;
  children: ReactNode;
  empty: string;
}) {
  return (
    <div className={`live-orders-page ${styles.frame}`}>
      <div className={styles.top}>
        <div className={styles.tvTitle}>{title}</div>
        {controls}
      </div>
      <div className={`live-orders-header ${styles.header}`}>{header}</div>
      <div className={`live-orders-board ${styles.board}`} role="region" aria-label={title} tabIndex={0}>
        {children ?? <p className={styles.empty}>{empty}</p>}
      </div>
    </div>
  );
}

export function OrderFact({ label, children, interactive = false }: { label: string; children: ReactNode; interactive?: boolean }) {
  return (
    <div className={`${styles.fact}${interactive ? " live-orders-interactive" : ""}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function OrderVisibility({ hidden }: { hidden: boolean }) {
  return <span className={styles.visibility} data-hidden={hidden}>{hidden ? "Hidden" : "Visible"}</span>;
}

export function OrderCard({
  phase, name, code, removal, reason, children, action, actionInteractive = false,
}: {
  phase: Phase;
  name: string;
  code: string;
  removal?: string;
  reason?: string;
  children: ReactNode;
  action?: ReactNode;
  actionInteractive?: boolean;
}) {
  return (
    <li className={styles.card} data-order-phase={phase}>
      <div className={styles.cardBody}>
        <div className={styles.identity}>
          <span className={styles.status}>{phaseLabels[phase]}</span>
          <h2>{name}</h2>
          <p className={styles.code}>{code}</p>
          {removal ? <p className={styles.removal}>Will be removed on {removal}</p> : null}
          {reason ? <p className={styles.reason}><strong>Cancel reason:</strong> {reason}</p> : null}
        </div>
        <dl className={styles.facts}>{children}</dl>
      </div>
      {action ? <div className={`${styles.actions}${actionInteractive ? " live-orders-interactive" : ""}`}>{action}</div> : null}
    </li>
  );
}

export function OrderList({ children }: { children: ReactNode }) {
  return <ul className={styles.orders}>{children}</ul>;
}
