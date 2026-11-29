"use client";

import { useState } from "react";

/** Password box with a Show/Hide button, so people can check what they typed. */
export function PasswordInput({ autoComplete, minLength, name = "password", label = "Password" }: { autoComplete: string; minLength?: number; name?: string; label?: string; required?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="row" style={{ flexWrap: "nowrap", gap: 8 }}>
      <input
        name={name}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        minLength={minLength}
        required
        aria-label={label}
      />
      <button
        type="button"
        className="btn ghost small"
        onClick={() => setShow(!show)}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
        style={{ minWidth: 72 }}
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}
