"use client";

import { useLayoutEffect, type CSSProperties, type FormEvent, type ReactNode } from "react";

const key = (token: string) => "success-plus:min-qty-scroll:" + token;
type Snapshot = { windowY: number; tableX: number; anchors: { id: string; top: number }[] };

export function PreservingMinQtyForm({ action, style, children }: {
  action: (data: FormData) => void | Promise<void>;
  style?: CSSProperties;
  children: ReactNode;
}) {
  function capture(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const field = form.elements.namedItem("restoreScroll") as HTMLInputElement | null;
    if (!field) return;
    const intent = form.elements.namedItem("submitIntent") as HTMLInputElement | null;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (intent) intent.value = submitter instanceof HTMLButtonElement && submitter.name === "mode" ? submitter.value : "";
    const row = form.closest<HTMLElement>("[data-min-qty-row]");
    const anchors = [row, row?.nextElementSibling, row?.previousElementSibling]
      .filter((candidate): candidate is Element => Boolean(candidate?.id))
      .map((candidate) => ({ id: candidate.id, top: candidate.getBoundingClientRect().top }));
    const snapshot: Snapshot = {
      windowY: window.scrollY,
      tableX: document.querySelector<HTMLElement>("[data-min-qty-scroll]")?.scrollLeft ?? 0,
      anchors,
    };
    try {
      const token = crypto.randomUUID();
      sessionStorage.setItem(key(token), JSON.stringify(snapshot));
      field.value = token;
    } catch {
      // Saving the inventory change must work even if browser storage is unavailable.
    }
  }
  return (
    <form action={action} style={style} onSubmitCapture={capture}>
      <input name="restoreScroll" type="hidden" defaultValue="" />
      <input name="submitIntent" type="hidden" defaultValue="" />
      {children}
    </form>
  );
}

export function RestoreMinQtyScroll({ token }: { token: string }) {
  useLayoutEffect(() => {
    if (!token) return;
    let snapshot: Snapshot;
    try {
      const stored = sessionStorage.getItem(key(token));
      if (!stored) return;
      snapshot = JSON.parse(stored) as Snapshot;
    } catch {
      return;
    }
    // Next may apply its own scroll after committing the redirected result.
    // Restore after that commit, using the next surviving row if Copy removed this one.
    const frame = requestAnimationFrame(() => {
      const next = requestAnimationFrame(() => {
        sessionStorage.removeItem(key(token));
        const table = document.querySelector<HTMLElement>("[data-min-qty-scroll]");
        if (table) table.scrollLeft = snapshot.tableX;
        const anchor = snapshot.anchors.find(({ id }) => document.getElementById(id));
        const target = anchor && document.getElementById(anchor.id);
        window.scrollTo({ top: target && anchor ? window.scrollY + target.getBoundingClientRect().top - anchor.top : snapshot.windowY, behavior: "instant" });
      });
      cancelNext = () => cancelAnimationFrame(next);
    });
    let cancelNext = () => {};
    return () => {
      cancelAnimationFrame(frame);
      cancelNext();
    };
  }, [token]);
  return null;
}
