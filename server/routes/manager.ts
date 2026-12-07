import { Router, Request, Response } from "express";
import crypto from "crypto";
import {
  getAllEmployees,
  getEmployeeById,
  getEmployeeByPasscode,
  createEmployee,
  updateEmployee,
  setEmployeePasscode,
  deleteEmployee,
  getFilteredTimesheets,
  getOpenTimeEntriesForEmployee,
  createTimeEntry,
  getTimeEntryById,
  updateTimeEntry,
  deleteTimeEntry,
  getArchiveMonthsData,
  getTimeEntriesForMonth,
  isMonthDownloaded,
  recordArchiveDownload,
  purgeMonthEntries,
  getForgottenShiftCount,
  processAutoClockOuts,
  resolveShiftRevision,
} from "../db.js";
import {
  COOKIE_NAME,
  createSessionToken,
  isValidManagerPasscode,
  hashEmployeePasscode,
  extractToken,
  requireManagerAuth,
  verifySessionToken,
} from "../auth.js";

import { rateLimit } from "../rateLimit.js";

const router = Router();

const loginLimiter = rateLimit({
  max: 10,
  windowMs: 15 * 60 * 1000,
  message: "Too many login attempts. Please try again later.",
});

// Manager Login
router.post("/login", loginLimiter, (req: Request, res: Response) => {
  const { passcode } = req.body;

  if (!passcode || !isValidManagerPasscode(passcode)) {
    return res.status(401).json({ error: "Incorrect manager passcode." });
  }

  const token = createSessionToken();
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    path: "/",
  });

  return res.json({
    success: true,
    token,
    message: "Manager logged in successfully.",
  });
});

// Check Session
router.get("/me", (req: Request, res: Response) => {
  const token = extractToken(req);
  const isValid = verifySessionToken(token);
  return res.json({ authenticated: isValid });
});

// Logout
router.post("/logout", (_req: Request, res: Response) => {
  res.clearCookie(COOKIE_NAME, { path: "/", sameSite: "none", secure: true });
  return res.json({ success: true });
});

// Apply auth to all subsequent manager routes
router.use(requireManagerAuth);

// ==========================================
// EMPLOYEES
// ==========================================

// List employees
router.get("/employees", async (_req: Request, res: Response) => {
  try {
    const list = await getAllEmployees();
    const employees = list.map((emp) => ({
      id: emp.id,
      name: emp.name,
      active: emp.active,
      allowRemote: Boolean(emp.allow_remote),
      createdAt: emp.created_at,
    }));

    return res.json({ employees });
  } catch (error: any) {
    console.error("List employees error:", error);
    return res.status(500).json({ error: "Failed to load employees." });
  }
});

// Add new employee
router.post("/employees", async (req: Request, res: Response) => {
  try {
    const { name, passcode, allowRemote, allow_remote } = req.body;

    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return res.status(400).json({ error: "Employee name is required." });
    }

    if (!passcode || typeof passcode !== "string" || !/^\d{4,6}$/.test(passcode)) {
      return res.status(400).json({ error: "Passcode must be between 4 and 6 numeric digits." });
    }

    // Check passcode uniqueness
    const existing = await getEmployeeByPasscode(passcode);
    if (existing) {
      return res.status(400).json({ error: "Passcode is already assigned to another employee. Please choose a unique passcode." });
    }

    const isRemoteAllowed = allowRemote !== undefined ? Boolean(allowRemote) : Boolean(allow_remote);
    const newId = `emp-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();

    await createEmployee({
      id: newId,
      name: name.trim(),
      passcode_hash: hashEmployeePasscode(passcode),
      active: true,
      allow_remote: isRemoteAllowed,
      created_at: nowIso,
    });

    return res.json({
      success: true,
      employee: {
        id: newId,
        name: name.trim(),
        active: true,
        allowRemote: isRemoteAllowed,
        createdAt: nowIso,
      },
    });
  } catch (error: any) {
    console.error("Create employee error:", error);
    return res.status(500).json({ error: "Failed to create employee." });
  }
});

// Update employee (passcode, name, active status, or allowRemote)
router.patch("/employees/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, passcode, active, allowRemote, allow_remote } = req.body;

    const currentEmp = await getEmployeeById(id);
    if (!currentEmp) {
      return res.status(404).json({ error: "Employee not found." });
    }

    // Validate passcode if provided
    if (passcode !== undefined) {
      if (!passcode || typeof passcode !== "string" || !/^\d{4,6}$/.test(passcode)) {
        return res.status(400).json({ error: "Passcode must be between 4 and 6 numeric digits." });
      }

      const duplicate = await getEmployeeByPasscode(passcode);
      if (duplicate && duplicate.id !== id) {
        return res.status(400).json({ error: "Passcode is already in use by another employee." });
      }
    }

    const updatedName = name !== undefined ? name.trim() : currentEmp.name;
    const updatedActive = active !== undefined ? Boolean(active) : currentEmp.active;
    const rawRemote = allowRemote !== undefined ? allowRemote : allow_remote;
    const updatedAllowRemote = rawRemote !== undefined ? Boolean(rawRemote) : Boolean(currentEmp.allow_remote);

    await updateEmployee(id, {
      name: updatedName,
      active: updatedActive,
      allow_remote: updatedAllowRemote,
    });
    if (passcode !== undefined) {
      await setEmployeePasscode(id, passcode);
    }

    return res.json({
      success: true,
      employee: {
        id,
        name: updatedName,
        active: updatedActive,
        allowRemote: updatedAllowRemote,
      },
    });
  } catch (error: any) {
    console.error("Update employee error:", error);
    return res.status(500).json({ error: "Failed to update employee." });
  }
});

// Delete employee permanently
router.delete("/employees/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const currentEmp = await getEmployeeById(id);
    if (!currentEmp) {
      return res.status(404).json({ error: "Employee not found." });
    }

    await deleteEmployee(id);
    return res.json({ success: true, message: "Employee deleted successfully." });
  } catch (error: any) {
    console.error("Delete employee error:", error);
    return res.status(500).json({ error: "Failed to delete employee." });
  }
});

// ==========================================
// TIMESHEETS
// ==========================================

export function calculateHours(
  clockInStr: string,
  clockOutStr: string | null,
  lunchStartStr: string | null,
  lunchEndStr: string | null
): number {
  if (!clockOutStr) return 0;

  const inTime = new Date(clockInStr).getTime();
  const outTime = new Date(clockOutStr).getTime();
  if (isNaN(inTime) || isNaN(outTime) || outTime <= inTime) return 0;

  let totalMs = outTime - inTime;

  if (lunchStartStr && lunchEndStr) {
    const lStart = new Date(lunchStartStr).getTime();
    const lEnd = new Date(lunchEndStr).getTime();
    if (!isNaN(lStart) && !isNaN(lEnd) && lEnd > lStart) {
      const lunchMs = lEnd - lStart;
      totalMs = Math.max(0, totalMs - lunchMs);
    }
  }

  const hours = totalMs / (1000 * 60 * 60);
  return Math.round(hours * 100) / 100;
}

/** Maps a stored time entry to the shape the manager UI (and printable report) consumes. */
function toTimesheetEntry(row: any, todayMidnightIso: string) {
  const clockIn = row.clock_in;
  const clockOut = row.clock_out;
  const lunchStart = row.lunch_start;
  const lunchEnd = row.lunch_end;

  const autoClockedOut = Boolean(row.auto_clocked_out);
  const flaggedForRevision = Boolean(row.flagged_for_revision && !row.revision_resolved);
  const revisionResolved = Boolean(row.revision_resolved);

  const isForgotten = Boolean(
    (clockOut === null && clockIn < todayMidnightIso) || flaggedForRevision
  );
  const hours = calculateHours(clockIn, clockOut, lunchStart, lunchEnd);

  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    employeeActive: row.employee_active,
    clockIn,
    clockInLocation: row.clock_in_location || null,
    clockInLatLng: row.clock_in_lat_lng || null,
    isRemote: Boolean(row.clock_in_location && !row.clock_in_location.includes("Warehouse Kiosk")),
    lunchStart,
    lunchStartLocation: row.lunch_start_location || null,
    lunchStartLatLng: row.lunch_start_lat_lng || null,
    lunchEnd,
    lunchEndLocation: row.lunch_end_location || null,
    lunchEndLatLng: row.lunch_end_lat_lng || null,
    clockOut,
    clockOutLocation: row.clock_out_location || null,
    clockOutLatLng: row.clock_out_lat_lng || null,
    isManualEdit: row.is_manual_edit,
    autoClockedIn: Boolean(row.auto_clocked_in),
    notes: row.notes || null,
    hours,
    isForgotten,
    isOpen: clockOut === null,
    autoClockedOut,
    flaggedForRevision,
    revisionResolved,
  };
}

// Get filtered timesheets
router.get("/timesheets", async (req: Request, res: Response) => {
  try {
    const { from, to, employeeId } = req.query;

    // Proactively process any shifts that have reached 11:59 PM same day
    await processAutoClockOuts().catch((err) => console.error("Auto clock-out error:", err));

    const rawEntries = await getFilteredTimesheets({
      employeeId: typeof employeeId === "string" ? employeeId : undefined,
      from: typeof from === "string" ? from : undefined,
      to: typeof to === "string" ? to : undefined,
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMidnightIso = today.toISOString();

    const flaggedForgottenCount = await getForgottenShiftCount(todayMidnightIso);

    const entries = rawEntries.map((row) => toTimesheetEntry(row, todayMidnightIso));
    const flaggedRevisionCount = entries.filter((e) => e.flaggedForRevision).length;
    const totalHoursWorkedRaw = entries.reduce((sum, e) => (e.clockOut !== null ? sum + e.hours : sum), 0);

    const totalHoursWorked = Math.round(totalHoursWorkedRaw * 100) / 100;

    return res.json({
      entries,
      totalHoursWorked,
      flaggedForgottenCount,
      flaggedRevisionCount,
    });
  } catch (error: any) {
    console.error("Get timesheets error:", error);
    return res.status(500).json({ error: "Failed to load timesheets." });
  }
});

// Check open shifts for employee (for "Forgot to clock in?" warning)
router.get("/employees/:id/open-shifts", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMidnightIso = today.toISOString();

    const openEntries = await getOpenTimeEntriesForEmployee(id);

    const openShifts = openEntries.map((r) => ({
      id: r.id,
      clockIn: r.clock_in,
      isBeforeToday: r.clock_in < todayMidnightIso,
    }));

    const hasOpenShiftFromPreviousDay = openShifts.some((s) => s.isBeforeToday);

    return res.json({
      hasOpenShift: openShifts.length > 0,
      hasOpenShiftFromPreviousDay,
      openShifts,
    });
  } catch (error: any) {
    console.error("Check open shifts error:", error);
    return res.status(500).json({ error: "Failed to check open shifts." });
  }
});

// Create manual entry ("Forgot to clock in?" / Manual shift creation panel)
router.post("/timesheets/manual", async (req: Request, res: Response) => {
  try {
    const { employeeId, clockIn, clock_in, lunchStart, lunch_start, lunchEnd, lunch_end, clockOut, clock_out, notes, location } = req.body;
    const manualLocation = location || "Manager Manual Entry";

    const cInRaw = clockIn || clock_in;
    const lStartRaw = lunchStart !== undefined ? lunchStart : lunch_start;
    const lEndRaw = lunchEnd !== undefined ? lunchEnd : lunch_end;
    const cOutRaw = clockOut !== undefined ? clockOut : clock_out;

    if (!employeeId || !cInRaw) {
      return res.status(400).json({ error: "Employee and clock-in date/time are required." });
    }

    const emp = await getEmployeeById(employeeId);
    if (!emp) {
      return res.status(404).json({ error: "Employee not found." });
    }

    const cInTime = new Date(cInRaw).getTime();
    if (isNaN(cInTime)) {
      return res.status(400).json({ error: "Invalid clock-in timestamp." });
    }

    let lStartMs: number | null = null;
    let lEndMs: number | null = null;
    let cOutMs: number | null = null;

    if (lStartRaw) {
      lStartMs = new Date(lStartRaw).getTime();
      if (isNaN(lStartMs)) return res.status(400).json({ error: "Invalid lunch start time." });
      if (lStartMs < cInTime) {
        return res.status(400).json({ error: "Lunch start cannot be earlier than clock-in time." });
      }
    }

    if (lEndRaw) {
      if (!lStartMs) {
        return res.status(400).json({ error: "Cannot have a lunch end time without a lunch start time." });
      }
      lEndMs = new Date(lEndRaw).getTime();
      if (isNaN(lEndMs)) return res.status(400).json({ error: "Invalid lunch end time." });
      if (lEndMs < lStartMs) {
        return res.status(400).json({ error: "Lunch end cannot be earlier than lunch start." });
      }
    }

    if (cOutRaw) {
      cOutMs = new Date(cOutRaw).getTime();
      if (isNaN(cOutMs)) return res.status(400).json({ error: "Invalid clock-out time." });
      if (cOutMs < cInTime) {
        return res.status(400).json({ error: "Clock-out cannot be earlier than clock-in time." });
      }
      if (lStartMs && !lEndMs) {
        return res.status(400).json({ error: "Cannot set clock-out while lunch start is active without a lunch end time." });
      }
      if (lEndMs && cOutMs < lEndMs) {
        return res.status(400).json({ error: "Clock-out cannot be earlier than lunch end time." });
      }
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMidnightIso = today.toISOString();

    const openShifts = await getOpenTimeEntriesForEmployee(employeeId);
    const hasPriorForgotten = openShifts.some((s) => s.clock_in < todayMidnightIso);

    const newId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await createTimeEntry({
      id: newId,
      employee_id: employeeId,
      clock_in: new Date(cInRaw).toISOString(),
      clock_in_location: manualLocation,
      lunch_start: lStartMs ? new Date(lStartRaw).toISOString() : null,
      lunch_start_location: lStartMs ? manualLocation : null,
      lunch_end: lEndMs ? new Date(lEndRaw).toISOString() : null,
      lunch_end_location: lEndMs ? manualLocation : null,
      clock_out: cOutMs ? new Date(cOutRaw).toISOString() : null,
      clock_out_location: cOutMs ? manualLocation : null,
      is_manual_edit: true,
      notes: notes || "Manager manual entry",
      created_at: nowIso,
    });

    return res.json({
      success: true,
      id: newId,
      hasPriorForgotten,
      message: hasPriorForgotten
        ? "Manual shift created. Warning: This employee has an open shift from a previous day that should be closed out."
        : "Manual shift created successfully.",
    });
  } catch (error: any) {
    console.error("Create manual timesheet error:", error);
    return res.status(500).json({ error: "Failed to create manual entry." });
  }
});

// Update timesheet inline
router.put("/timesheets/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { clock_in, lunch_start, lunch_end, clock_out, notes } = req.body;

    if (!clock_in) {
      return res.status(400).json({ error: "Clock-in time is required." });
    }

    const cIn = new Date(clock_in).getTime();
    if (isNaN(cIn)) return res.status(400).json({ error: "Invalid clock-in time." });

    let lStart: number | null = null;
    let lEnd: number | null = null;
    let cOut: number | null = null;

    if (lunch_start) {
      lStart = new Date(lunch_start).getTime();
      if (isNaN(lStart)) return res.status(400).json({ error: "Invalid lunch start time." });
      if (lStart < cIn) {
        return res.status(400).json({ error: "Lunch start cannot be earlier than clock-in time." });
      }
    }

    if (lunch_end) {
      if (!lunch_start) {
        return res.status(400).json({ error: "Cannot have a lunch end time without a lunch start time." });
      }
      lEnd = new Date(lunch_end).getTime();
      if (isNaN(lEnd)) return res.status(400).json({ error: "Invalid lunch end time." });
      if (lEnd < (lStart as number)) {
        return res.status(400).json({ error: "Lunch end cannot be earlier than lunch start." });
      }
    }

    if (clock_out) {
      cOut = new Date(clock_out).getTime();
      if (isNaN(cOut)) return res.status(400).json({ error: "Invalid clock-out time." });
      if (cOut < cIn) {
        return res.status(400).json({ error: "Clock-out cannot be earlier than clock-in." });
      }
      if (lStart && !lEnd) {
        return res.status(400).json({ error: "Cannot clock out while on lunch break. Please set lunch end first." });
      }
      if (lEnd && cOut < lEnd) {
        return res.status(400).json({ error: "Clock-out cannot be earlier than lunch end." });
      }
    }

    const existing = await getTimeEntryById(id);
    if (!existing) {
      return res.status(404).json({ error: "Time entry not found." });
    }

    await updateTimeEntry(id, {
      clock_in: new Date(clock_in).toISOString(),
      lunch_start: lunch_start ? new Date(lunch_start).toISOString() : null,
      lunch_end: lunch_end ? new Date(lunch_end).toISOString() : null,
      clock_out: clock_out ? new Date(clock_out).toISOString() : null,
      is_manual_edit: true,
      flagged_for_revision: false,
      revision_resolved: true,
      notes: notes !== undefined ? notes : existing.notes,
    });

    return res.json({ success: true, message: "Time entry updated and revision saved." });
  } catch (error: any) {
    console.error("Update timesheet error:", error);
    return res.status(500).json({ error: "Failed to update time entry." });
  }
});

// Explicitly resolve revision flag on a shift (e.g. manager verified employee worked until 11:59PM)
router.post("/timesheets/:id/resolve-revision", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { notes } = req.body;

    const existing = await getTimeEntryById(id);
    if (!existing) {
      return res.status(404).json({ error: "Time entry not found." });
    }

    const updatedNote = notes !== undefined ? notes : existing.notes ? `${existing.notes} (Revision confirmed by manager)` : "Revision confirmed by manager";
    await resolveShiftRevision(id, updatedNote);

    return res.json({ success: true, message: "Revision flag resolved successfully." });
  } catch (error: any) {
    console.error("Resolve shift revision error:", error);
    return res.status(500).json({ error: "Failed to resolve revision." });
  }
});

// Delete timesheet entry
router.delete("/timesheets/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await getTimeEntryById(id);
    if (!existing) {
      return res.status(404).json({ error: "Time entry not found." });
    }

    await deleteTimeEntry(id);
    return res.json({ success: true, message: "Time entry deleted." });
  } catch (error: any) {
    console.error("Delete timesheet error:", error);
    return res.status(500).json({ error: "Failed to delete time entry." });
  }
});

// ==========================================
// ARCHIVE
// ==========================================

// Get available months with stats
router.get("/archive/months", async (_req: Request, res: Response) => {
  try {
    const data = await getArchiveMonthsData();
    return res.json(data);
  } catch (error: any) {
    console.error("Get archive months error:", error);
    return res.status(500).json({ error: "Failed to load archive months." });
  }
});

type ArchiveSortBy = "date" | "employee";

/** Parses ?sortBy=date|employee&order=asc|desc (defaults: employee, ascending). */
function parseArchiveSort(query: Request["query"]): { sortBy: ArchiveSortBy; order: "asc" | "desc" } {
  return {
    sortBy: query.sortBy === "date" ? "date" : "employee",
    order: query.order === "desc" ? "desc" : "asc",
  };
}

/**
 * Orders rows the way the printable report does: the chosen key follows `order`,
 * the other key keeps its natural order (employees A-Z, dates oldest first).
 */
function sortArchiveRows<T extends { employee_name: string; clock_in: string }>(
  rows: T[],
  sortBy: ArchiveSortBy,
  order: "asc" | "desc"
): T[] {
  const dir = order === "desc" ? -1 : 1;
  const byName = (a: T, b: T) => a.employee_name.localeCompare(b.employee_name, undefined, { sensitivity: "base" });
  const byTime = (a: T, b: T) => new Date(a.clock_in).getTime() - new Date(b.clock_in).getTime();
  return [...rows].sort((a, b) =>
    sortBy === "date" ? dir * byTime(a, b) || byName(a, b) : dir * byName(a, b) || byTime(a, b)
  );
}

// Month's entries in the same shape as the timesheets report (used for the printable archive)
router.get("/archive/entries", async (req: Request, res: Response) => {
  try {
    const { month } = req.query;
    if (!month || typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Invalid month format (YYYY-MM expected)." });
    }
    const rows = await getTimeEntriesForMonth(month);
    if (rows.length === 0) {
      return res.status(404).json({ error: "No entries found for selected month." });
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMidnightIso = today.toISOString();
    return res.json({ entries: rows.map((row) => toTimesheetEntry(row, todayMidnightIso)) });
  } catch (error: any) {
    console.error("Get archive entries error:", error);
    return res.status(500).json({ error: "Failed to load entries for the selected month." });
  }
});

// Record that a month was exported (printed / saved as PDF) so it can be purged
router.post("/archive/mark-exported", async (req: Request, res: Response) => {
  try {
    const { month } = req.body;
    if (!month || typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Invalid month format (YYYY-MM expected)." });
    }
    await recordArchiveDownload(month);
    return res.json({ success: true });
  } catch (error: any) {
    console.error("Mark archive exported error:", error);
    return res.status(500).json({ error: "Failed to record the export." });
  }
});

// Export CSV for month (same columns and ordering as the printable report)
router.get("/archive/export", async (req: Request, res: Response) => {
  try {
    const { month } = req.query;
    if (!month || typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Invalid month format (YYYY-MM expected)." });
    }
    const { sortBy, order } = parseArchiveSort(req.query);

    const rows = await getTimeEntriesForMonth(month);
    if (rows.length === 0) {
      return res.status(404).json({ error: "No entries found for selected month." });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayMidnightIso = today.toISOString();
    const entries = sortArchiveRows(rows, sortBy, order).map((row) => toTimesheetEntry(row, todayMidnightIso));

    const tz = process.env.APP_TIMEZONE || "America/Los_Angeles";
    const fmtDate = (iso: string) =>
      new Date(iso).toLocaleDateString("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    const fmtTime = (iso: string | null) =>
      iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }) : "";

    const flagLabels = (e: ReturnType<typeof toTimesheetEntry>): string => {
      const flags: string[] = [];
      if (e.flaggedForRevision) flags.push("Needs revision");
      else if (e.autoClockedOut) flags.push(e.revisionResolved ? "Auto clock-out (resolved)" : "Auto clock-out");
      if (e.isOpen) flags.push(e.isForgotten ? "Not clocked out" : "In progress");
      if (e.isManualEdit) flags.push("Manually edited");
      if (e.autoClockedIn) flags.push("Auto clock-in");
      if (e.isRemote) flags.push("Remote");
      return flags.join("; ");
    };

    const headers = [
      "Employee",
      "Date",
      "Clock In",
      "Clock In Location",
      "Lunch Out",
      "Lunch Out Location",
      "Lunch In",
      "Lunch In Location",
      "Clock Out",
      "Clock Out Location",
      "Hours",
      "Flags",
      "Notes",
    ];

    const escapeCsv = (val: string | number | boolean) => {
      const str = String(val ?? "");
      if (str.includes(",") || str.includes('"') || str.includes("\n")) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvRows = [headers.join(",")];
    for (const e of entries) {
      csvRows.push(
        [
          e.employeeName,
          fmtDate(e.clockIn),
          fmtTime(e.clockIn),
          e.clockInLocation || "",
          fmtTime(e.lunchStart),
          e.lunchStartLocation || "",
          fmtTime(e.lunchEnd),
          e.lunchEndLocation || "",
          fmtTime(e.clockOut),
          e.clockOutLocation || "",
          e.clockOut ? e.hours.toFixed(2) : "0.00",
          flagLabels(e),
          e.notes || "",
        ]
          .map(escapeCsv)
          .join(",")
      );
    }

    await recordArchiveDownload(month);

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="timesheets-${month}.csv"`);
    return res.send(csvRows.join("\r\n"));
  } catch (error: any) {
    console.error("Export archive CSV error:", error);
    return res.status(500).json({ error: "Failed to export CSV." });
  }
});

// Purge old month entries
router.post("/archive/purge", async (req: Request, res: Response) => {
  try {
    const { month } = req.body;
    if (!month || typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: "Invalid month format (YYYY-MM expected)." });
    }

    const now = new Date();
    const currentMonth = now.toISOString().slice(0, 7);

    if (month === currentMonth) {
      return res.status(400).json({
        error: "Cannot purge the current in-progress month. Only completed past months can be purged.",
      });
    }

    const downloaded = await isMonthDownloaded(month);
    if (!downloaded) {
      return res.status(400).json({
        error: "You must download this month's CSV export before it can be purged.",
      });
    }

    const purgedCount = await purgeMonthEntries(month);
    if (purgedCount === 0) {
      return res.status(400).json({ error: "No entries found for this month to purge." });
    }

    return res.json({
      success: true,
      message: `Successfully purged ${purgedCount} entries for ${month}.`,
      purgedCount,
    });
  } catch (error: any) {
    console.error("Purge archive error:", error);
    return res.status(500).json({ error: "Failed to purge archive." });
  }
});

export default router;
