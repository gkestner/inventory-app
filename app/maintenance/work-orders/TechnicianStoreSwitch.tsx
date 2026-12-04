"use client";

import { useActionState, type CSSProperties } from "react";

type Result = { message: string; error: boolean };

export default function TechnicianStoreSwitch({
  action, id, locationId, locations, labelStyle, inputStyle, buttonStyle,
}: {
  action: (_previous: Result, formData: FormData) => Promise<Result>;
  id: string;
  locationId: string;
  locations: Array<{ id: string; name: string }>;
  labelStyle: CSSProperties;
  inputStyle: CSSProperties;
  buttonStyle: CSSProperties;
}) {
  const [result, submit, pending] = useActionState(action, { message: "", error: false });
  return (
    <details className="tech-store-switch">
      <summary>Change Store</summary>
      <p className="tech-step-description" style={{ marginBlock: 8 }}>Changes this job’s store only. Existing requests, charges, notes, and mileage stay as they are.</p>
      <form action={submit} className="tech-store-fields" style={{ alignItems: "end" }}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="fromLocationId" value={locationId} />
        <label style={labelStyle}>New Store
          <select name="locationId" defaultValue="" style={inputStyle} required>
            <option value="" disabled>Choose an assigned store…</option>
            {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending} className="tech-primary-button" style={buttonStyle}>{pending ? "Saving Store…" : "Save Store Change"}</button>
      </form>
      {result.message ? <p role={result.error ? "alert" : "status"}>{result.message}</p> : null}
    </details>
  );
}
