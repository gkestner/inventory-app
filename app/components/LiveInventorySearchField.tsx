"use client";

import { useEffect, useId, useRef, useState, useTransition, type InputHTMLAttributes } from "react";
import { useRouter } from "next/navigation";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "defaultValue" | "onChange" | "value"> & {
  defaultValue?: string;
  /** An item search starts at page 1 but keeps the rest of this GET form's filters. */
  resetParams?: readonly string[];
  help?: boolean;
};

const defaultResetParams = ["page", "arrivedPage", "completedPage", "offset"];

export default function LiveInventorySearchField({
  defaultValue = "", name = "q", resetParams = defaultResetParams, type = "search", maxLength = 120,
  help = false, "aria-describedby": describedBy, ...rest
}: Props) {
  const router = useRouter();
  const search = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hintId = useId();
  const [value, setValue] = useState(defaultValue);
  const [pending, startTransition] = useTransition();
  const lastTyped = useRef<string | null>(null);

  useEffect(() => {
    if (defaultValue === lastTyped.current) { lastTyped.current = null; return; }
    // Update when a link/form clears or replaces the search, not when an older request
    // finishes while the user is still entering a newer query.
    if (lastTyped.current === null || document.activeElement !== search.current) setValue(defaultValue);
  }, [defaultValue]);

  useEffect(() => {
    const form = search.current?.form;
    const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = undefined; };
    const syncFromHistory = () => {
      cancel();
      lastTyped.current = null;
      setValue(new URLSearchParams(window.location.search).get(name) ?? "");
    };
    form?.addEventListener("submit", cancel);
    window.addEventListener("popstate", syncFromHistory);
    return () => {
      cancel();
      form?.removeEventListener("submit", cancel);
      window.removeEventListener("popstate", syncFromHistory);
    };
  }, [name]);

  return (
    <>
      <input {...rest} ref={search} type={type} name={name} maxLength={maxLength} value={value}
        aria-describedby={[describedBy, help ? hintId : undefined].filter(Boolean).join(" ") || undefined}
        aria-busy={pending || undefined}
        onChange={(event) => {
          const input = event.currentTarget;
          const nextValue = input.value;
          const form = input.form;
          setValue(nextValue);
          lastTyped.current = nextValue.trim();
          if (timer.current) clearTimeout(timer.current);
          if (!form || form.method.toLowerCase() !== "get") return;
          timer.current = setTimeout(() => {
            timer.current = undefined;
            if (!input.isConnected || !form.isConnected || input.value !== nextValue) return;
            const target = new URL(form.action, window.location.href);
            if (target.origin !== window.location.origin) return;
            const params = new URLSearchParams();
            for (const [key, val] of new FormData(form)) {
              if (typeof val === "string" && val !== "" && !resetParams.includes(key)) params.append(key, val);
            }
            const destination = target.pathname + (params.size ? "?" + params.toString() : "") + target.hash;
            if (destination === window.location.pathname + window.location.search + window.location.hash) return;
            startTransition(() => router.replace(destination, { scroll: false }));
          }, 180);
        }} />
      {help ? <small id={hintId} style={{ fontWeight: 400 }}>Filters as you type. Try oven, 369 to match both terms.</small> : null}
    </>
  );
}
