import React from "react";
import { createPortal } from "react-dom";
import { TimeEntry } from "../../types";
import { formatTimeOnly } from "../../utils/time";

const BUSINESS_NAME = (import.meta.env.VITE_BUSINESS_NAME as string | undefined) || "Time Clock";
const BUSINESS_LOGO_URL = import.meta.env.VITE_BUSINESS_LOGO_URL as string | undefined;

interface PrintableTimesheetProps {
  entries: TimeEntry[];
  /** Filter values (YYYY-MM-DD, may be empty) shown in the report header. */
  filterFrom: string;
  filterTo: string;
  /** Selected employee's name, or null when the report covers everyone. */
  employeeName: string | null;
  onlyFlagged: boolean;
  /** Overrides the "Period" line (e.g. "August 2026" for a monthly archive). */
  periodLabel?: string;
  /** Sort key and direction. Dates default to oldest first and employees to A-Z. */
  sortBy?: "date" | "employee";
  order?: "asc" | "desc";
}

function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatLongDate(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatRangeLabel(from: string, to: string): string {
  if (from && to) return from === to ? formatLongDate(parseLocalDate(from)) : `${formatLongDate(parseLocalDate(from))} – ${formatLongDate(parseLocalDate(to))}`;
  if (from) return `From ${formatLongDate(parseLocalDate(from))}`;
  if (to) return `Through ${formatLongDate(parseLocalDate(to))}`;
  return "All dates";
}

function formatShiftDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", year: "numeric" });
}

/** Strip the leading emoji the kiosk adds to locations so the printout stays clean. */
function cleanLocation(loc?: string | null): string | null {
  if (!loc) return null;
  return loc.replace(/^(📍|🏢|📱)\s*/u, "").trim() || null;
}

function locationSummary(entry: TimeEntry): string | null {
  const parts: string[] = [];
  const inLoc = cleanLocation(entry.clockInLocation);
  const outLoc = cleanLocation(entry.clockOutLocation);
  if (inLoc) parts.push(`In: ${inLoc}`);
  if (outLoc && outLoc !== inLoc) parts.push(`Out: ${outLoc}`);
  return parts.length ? parts.join("  ·  ") : null;
}

function flagLabels(entry: TimeEntry): string[] {
  const flags: string[] = [];
  if (entry.flaggedForRevision) flags.push("Needs revision");
  else if (entry.autoClockedOut) flags.push(entry.revisionResolved ? "Auto clock-out (resolved)" : "Auto clock-out");
  if (entry.isOpen) flags.push(entry.isForgotten ? "Not clocked out" : "In progress");
  if (entry.isManualEdit) flags.push("Manually edited");
  if (entry.autoClockedIn) flags.push("Auto clock-in");
  if (entry.isRemote) flags.push("Remote");
  return flags;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function groupByEmployee(
  entries: TimeEntry[],
  nameDir: 1 | -1 = 1
): Array<{ id: string; name: string; entries: TimeEntry[] }> {
  const groups = new Map<string, { id: string; name: string; entries: TimeEntry[] }>();
  for (const e of entries) {
    const g = groups.get(e.employeeId) ?? { id: e.employeeId, name: e.employeeName, entries: [] };
    g.entries.push(e);
    groups.set(e.employeeId, g);
  }
  return Array.from(groups.values()).sort(
    (a, b) => nameDir * a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );
}

/**
 * Print-only timesheet report. It is hidden on screen and revealed by the
 * `@media print` rules in index.css, so it always reflects the manager's
 * current date, employee, and flagged filters.
 */
export const PrintableTimesheet: React.FC<PrintableTimesheetProps> = ({
  entries,
  filterFrom,
  filterTo,
  employeeName,
  onlyFlagged,
  periodLabel,
  sortBy = "employee",
  order = "asc",
}) => {
  // Each employee gets their own page. The chosen sort key follows `order`; the other keeps its natural order.
  const dir: 1 | -1 = order === "desc" ? -1 : 1;
  const dateDir = sortBy === "date" ? dir : 1;
  const nameDir = sortBy === "employee" ? dir : 1;
  const chronological = [...entries].sort(
    (a, b) => dateDir * (new Date(a.clockIn).getTime() - new Date(b.clockIn).getTime())
  );
  const groups = groupByEmployee(chronological, nameDir);
  const sumHours = (list: TimeEntry[]) => round2(list.filter((e) => !e.isOpen).reduce((s, e) => s + (e.hours || 0), 0));
  const grandTotal = sumHours(chronological);
  const generated = new Date().toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

  return createPortal(
    <div id="print-area" aria-hidden="true">
      <header className="print-header">
        <div className="print-brand">
          {BUSINESS_LOGO_URL && <img src={BUSINESS_LOGO_URL} alt="" className="print-logo" />}
          <div>
            <div className="print-business">{BUSINESS_NAME}</div>
            <div className="print-title">Timesheet Report</div>
          </div>
        </div>
        <dl className="print-meta">
          <div><dt>Period</dt><dd>{periodLabel ?? formatRangeLabel(filterFrom, filterTo)}</dd></div>
          <div><dt>Employee</dt><dd>{employeeName ?? "All employees"}</dd></div>
          {onlyFlagged && <div><dt>Filter</dt><dd>Flagged shifts only</dd></div>}
          <div><dt>Generated</dt><dd>{generated}</dd></div>
        </dl>
      </header>

      {groups.length === 0 && <p className="print-empty">No shifts match the selected filters.</p>}

      {groups.map((group, index) => (
        <section key={group.id} className={`print-section${index > 0 && employeeName === null ? " print-page-break" : ""}`}>
          {employeeName === null && <h2 className="print-employee">{group.name}</h2>}
          <table className="print-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Clock in</th>
                <th>Lunch out</th>
                <th>Lunch in</th>
                <th>Clock out</th>
                <th className="num">Hours</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {group.entries.map((e) => {
                const flags = flagLabels(e);
                const loc = locationSummary(e);
                return (
                  <tr key={e.id}>
                    <td className="nowrap">{formatShiftDate(e.clockIn)}</td>
                    <td className="nowrap">{formatTimeOnly(e.clockIn)}</td>
                    <td className="nowrap">{e.lunchStart ? formatTimeOnly(e.lunchStart) : "—"}</td>
                    <td className="nowrap">{e.lunchEnd ? formatTimeOnly(e.lunchEnd) : "—"}</td>
                    <td className="nowrap">{e.clockOut ? formatTimeOnly(e.clockOut) : "—"}</td>
                    <td className="num">{e.isOpen ? "—" : (e.hours || 0).toFixed(2)}</td>
                    <td className="notes">
                      {flags.length > 0 && <span className="print-flags">{flags.join(" · ")}</span>}
                      {e.notes && <span className="print-note">{e.notes}</span>}
                      {loc && <span className="print-loc">{loc}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="total-label">
                  {group.name} — {group.entries.filter((e) => !e.isOpen).length} completed shift(s)
                </td>
                <td className="num total-value">{sumHours(group.entries).toFixed(2)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </section>
      ))}

      {employeeName === null && groups.length > 1 && (
        <div className="print-grand-total">
          Total, all employees: <strong>{grandTotal.toFixed(2)} hours</strong>
        </div>
      )}
    </div>,
    document.body
  );
};
