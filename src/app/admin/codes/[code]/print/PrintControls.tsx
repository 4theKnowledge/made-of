"use client";

/** On-screen controls for the QR print sheet. Hidden when printing. */
export function PrintControls({ copies }: { copies: number }) {
  return (
    <form
      method="get"
      className="qr-controls"
      style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}
    >
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
        Cards per sheet
        <select
          name="copies"
          defaultValue={String(copies)}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
        >
          {[1, 2, 4, 6, 8].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn" onClick={() => window.print()}>
        Print
      </button>
    </form>
  );
}
