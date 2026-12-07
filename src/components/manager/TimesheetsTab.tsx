import React, { useState, useEffect, useMemo } from "react";
import {
  AlertTriangle,
  Trash2,
  Edit2,
  Check,
  X,
  UserCheck,
  PlusCircle,
  Printer,
  CheckCircle2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowUpAZ,
  ArrowDownAZ,
  MapPin,
  Building2,
  Smartphone,
  ExternalLink,
} from "lucide-react";
import { Employee, TimeEntry } from "../../types";
import { TimePicker12 } from "../common/TimePicker12";
import { ConfirmModal } from "../common/ConfirmModal";
import { PrintableTimesheet, formatRangeLabel } from "./PrintableTimesheet";
import { format12HourTime, formatTimeOnly, getLocalTodayString } from "../../utils/time";
import { managerFetch, safeJsonParse } from "../../utils/managerAuth";

export type TimesheetSortField = "date" | "employee" | "hours" | "status";
export type SortDirection = "asc" | "desc";

function safeGetGoogleMapsUrl(location: string, latLng?: { lat: number; lng: number } | null): string {
  try {
    if (latLng && typeof latLng.lat === "number" && typeof latLng.lng === "number" && !isNaN(latLng.lat) && !isNaN(latLng.lng)) {
      return `https://www.google.com/maps?q=${latLng.lat},${latLng.lng}`;
    }

    if (location.startsWith("📍 Lat:") || location.includes("Lat:")) {
      const matches = location.match(/Lat:\s*([-\d.]+),\s*Lng:\s*([-\d.]+)/);
      if (matches && matches[1] && matches[2]) {
        return `https://www.google.com/maps?q=${matches[1]},${matches[2]}`;
      }
    }

    // Strip leading emojis cleanly using unicode flag to prevent surrogate pair slicing
    const cleanAddress = location.replace(/^(📍|🏢|📱)\s*/u, "").trim();
    const queryStr = cleanAddress || location;

    try {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryStr)}`;
    } catch {
      // Fallback if there are any orphaned surrogate pairs
      const safeStr = queryStr.replace(/[\uD800-\uDFFF]/g, "").trim();
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(safeStr || "Location")}`;
    }
  } catch {
    return "https://www.google.com/maps";
  }
}

function LocationBadge({
  location,
  latLng,
}: {
  location?: string | null;
  latLng?: { lat: number; lng: number } | null;
}) {
  if (!location || typeof location !== "string") return null;

  const isRemote = !location.includes("Warehouse Kiosk");
  // Kiosk punches are the norm; only call out locations that are somewhere else.
  if (!isRemote) return null;
  const mapsUrl = safeGetGoogleMapsUrl(location, latLng);

  return (
    <a
      href={mapsUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium transition-all cursor-pointer group shrink-0 ${
        isRemote
          ? "bg-blue-950/70 text-blue-300 border border-blue-800/80 hover:bg-blue-900/90 hover:text-blue-100 hover:border-blue-500 shadow-xs"
          : "bg-zinc-800/80 text-zinc-300 border border-zinc-700/80 hover:bg-zinc-700/90 hover:text-white hover:border-zinc-500"
      }`}
      title={`${location} — open in Google Maps`}
    >
      {isRemote ? (
        <MapPin className="w-3 h-3 text-blue-400 shrink-0 group-hover:scale-110 transition-transform" />
      ) : (
        <Building2 className="w-3 h-3 text-zinc-400 shrink-0 group-hover:scale-110 transition-transform" />
      )}
      <span className="font-sans underline decoration-blue-400/40 group-hover:decoration-blue-200 underline-offset-2">
        Remote
      </span>
      <ExternalLink className="w-2.5 h-2.5 opacity-70 group-hover:opacity-100 shrink-0 text-zinc-400 group-hover:text-white transition-opacity" />
    </a>
  );
}

function formatRowDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", year: "numeric" });
}

/** Time of day, with a "+1 day" hint when the punch falls on a different day than the shift's clock-in. */
function formatPunch(iso: string, clockInIso: string): string {
  const sameDay = new Date(iso).toDateString() === new Date(clockInIso).toDateString();
  return sameDay ? formatTimeOnly(iso) : `${formatTimeOnly(iso)} (next day)`;
}

export const TimesheetsTab: React.FC = () => {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [totalHours, setTotalHours] = useState<number>(0);
  const [flaggedForgottenCount, setFlaggedForgottenCount] = useState<number>(0);
  const [flaggedRevisionCount, setFlaggedRevisionCount] = useState<number>(0);
  const [filterOnlyFlagged, setFilterOnlyFlagged] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Sorting state (default: most recent clock in first)
  const [sortField, setSortField] = useState<TimesheetSortField>("date");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  // Filters
  const [filterFrom, setFilterFrom] = useState<string>("");
  const [filterTo, setFilterTo] = useState<string>("");
  const [filterEmployeeId, setFilterEmployeeId] = useState<string>("all");

  // Notifications
  const [notification, setNotification] = useState<{ text: string; isError?: boolean } | null>(null);

  // Inline editing state
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editData, setEditData] = useState<{
    clockIn: string;
    lunchStart: string | null;
    lunchEnd: string | null;
    clockOut: string | null;
    notes: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // Quick resolve state
  const [isResolvingId, setIsResolvingId] = useState<string | null>(null);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<TimeEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // "Forgot to clock in?" / Manual shift panel state
  const [isForgotPanelOpen, setIsForgotPanelOpen] = useState<boolean>(false);
  const [forgotEmpId, setForgotEmpId] = useState<string>("");
  const [forgotClockIn, setForgotClockIn] = useState<string>(new Date().toISOString());
  const [forgotLunchStart, setForgotLunchStart] = useState<string | null>(null);
  const [forgotLunchEnd, setForgotLunchEnd] = useState<string | null>(null);
  const [forgotClockOut, setForgotClockOut] = useState<string | null>(null);
  const [forgotNotes, setForgotNotes] = useState<string>("Manager manual time entry");
  const [forgotAmberWarning, setForgotAmberWarning] = useState<string | null>(null);
  const [isSubmittingForgot, setIsSubmittingForgot] = useState<boolean>(false);

  const showNotification = (text: string, isError = false) => {
    setNotification({ text, isError });
    setTimeout(() => setNotification(null), 4500);
  };

  // Quick resolve revision flag (e.g. employee worked until 11:59PM)
  const handleResolveRevision = async (id: string) => {
    setIsResolvingId(id);
    try {
      const res = await managerFetch(`/api/manager/timesheets/${id}/resolve-revision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await safeJsonParse(res);
      if (res.ok) {
        showNotification("Shift revision resolved successfully.");
        fetchTimesheets();
      } else {
        showNotification(data.error || "Failed to resolve revision.", true);
      }
    } catch {
      showNotification("Network error resolving revision.", true);
    } finally {
      setIsResolvingId(null);
    }
  };

  // Fetch employees for dropdowns
  const fetchEmployees = async () => {
    try {
      const res = await managerFetch("/api/manager/employees");
      const data = await safeJsonParse(res);
      if (res.ok) {
        setEmployees(data.employees || []);
        if (data.employees?.length > 0 && !forgotEmpId) {
          setForgotEmpId(data.employees[0].id);
        }
      }
    } catch (err) {
      console.error("Failed to load employees for filter", err);
    }
  };

  // Fetch timesheets
  const fetchTimesheets = async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterFrom) params.append("from", filterFrom);
      if (filterTo) params.append("to", filterTo);
      if (filterEmployeeId && filterEmployeeId !== "all") params.append("employeeId", filterEmployeeId);

      const res = await managerFetch(`/api/manager/timesheets?${params.toString()}`);
      const data = await safeJsonParse(res);
      if (res.ok) {
        setEntries(data.entries || []);
        setTotalHours(data.totalHoursWorked || 0);
        setFlaggedForgottenCount(data.flaggedForgottenCount || 0);
        setFlaggedRevisionCount(data.flaggedRevisionCount || 0);
      } else {
        showNotification(data.error || "Failed to load timesheets.", true);
      }
    } catch (err) {
      console.error("Failed to load timesheets", err);
      showNotification("Failed to load timesheets.", true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  useEffect(() => {
    fetchTimesheets();
  }, [filterFrom, filterTo, filterEmployeeId]);

  // Check open shifts when employee is selected in "Forgot to clock in?"
  useEffect(() => {
    if (!forgotEmpId) {
      setForgotAmberWarning(null);
      return;
    }

    const checkOpenShifts = async () => {
      try {
        const res = await managerFetch(`/api/manager/employees/${forgotEmpId}/open-shifts`);
        const data = await safeJsonParse(res);
        if (res.ok) {
          if (data.hasOpenShiftFromPreviousDay) {
            const empName = employees.find((e) => e.id === forgotEmpId)?.name || "Employee";
            setForgotAmberWarning(
              `Notice: ${empName} already has an open (not-yet-clocked-out) shift from a previous day. Remember to close out that previous shift as well.`
            );
          } else {
            setForgotAmberWarning(null);
          }
        }
      } catch (err) {
        console.error("Error checking open shifts", err);
      }
    };

    checkOpenShifts();
  }, [forgotEmpId, employees]);

  // Start inline editing
  const handleStartEdit = (entry: TimeEntry) => {
    setEditingRowId(entry.id);
    setEditError(null);
    setEditData({
      clockIn: entry.clockIn,
      lunchStart: entry.lunchStart,
      lunchEnd: entry.lunchEnd,
      clockOut: entry.clockOut,
      notes: entry.notes || "",
    });
  };

  // Cancel inline editing
  const handleCancelEdit = () => {
    setEditingRowId(null);
    setEditData(null);
    setEditError(null);
  };

  // Save inline edit
  const handleSaveEdit = async (id: string) => {
    if (!editData) return;

    // Validate ordering client-side first
    const cIn = new Date(editData.clockIn).getTime();
    if (isNaN(cIn)) {
      setEditError("Valid clock-in time is required.");
      return;
    }

    if (editData.lunchStart) {
      const lStart = new Date(editData.lunchStart).getTime();
      if (lStart < cIn) {
        setEditError("Lunch start cannot be earlier than clock in.");
        return;
      }
    }

    if (editData.lunchEnd) {
      if (!editData.lunchStart) {
        setEditError("Lunch start is required if lunch end is specified.");
        return;
      }
      const lStart = new Date(editData.lunchStart).getTime();
      const lEnd = new Date(editData.lunchEnd).getTime();
      if (lEnd < lStart) {
        setEditError("Lunch end cannot be earlier than lunch start.");
        return;
      }
    }

    if (editData.clockOut) {
      const cOut = new Date(editData.clockOut).getTime();
      if (cOut < cIn) {
        setEditError("Clock out cannot be earlier than clock in.");
        return;
      }
      if (editData.lunchStart && !editData.lunchEnd) {
        setEditError("Cannot clock out while on lunch break. Please specify lunch end.");
        return;
      }
      if (editData.lunchEnd) {
        const lEnd = new Date(editData.lunchEnd).getTime();
        if (cOut < lEnd) {
          setEditError("Clock out cannot be earlier than lunch end.");
          return;
        }
      }
    }

    setIsSavingEdit(true);
    setEditError(null);

    try {
      const res = await managerFetch(`/api/manager/timesheets/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: editData.clockIn,
          lunch_start: editData.lunchStart,
          lunch_end: editData.lunchEnd,
          clock_out: editData.clockOut,
          notes: editData.notes,
        }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        setEditError(data.error || "Failed to update timesheet.");
      } else {
        showNotification("Time entry updated successfully.");
        setEditingRowId(null);
        setEditData(null);
        fetchTimesheets();
      }
    } catch (err) {
      setEditError("Network error while saving.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Delete timesheet handler
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    try {
      const res = await managerFetch(`/api/manager/timesheets/${deleteTarget.id}`, {
        method: "DELETE",
      });

      const data = await safeJsonParse(res);

      if (res.ok) {
        showNotification("Timesheet entry deleted.");
        setDeleteTarget(null);
        fetchTimesheets();
      } else {
        showNotification(data.error || "Failed to delete entry.", true);
      }
    } catch (err) {
      showNotification("Network error deleting entry.", true);
    } finally {
      setIsDeleting(false);
    }
  };

  // Submit manual shift entry
  const handleSubmitForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmpId || !forgotClockIn) return;

    setIsSubmittingForgot(true);

    try {
      const res = await managerFetch("/api/manager/timesheets/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: forgotEmpId,
          clockIn: forgotClockIn,
          lunchStart: forgotLunchStart,
          lunchEnd: forgotLunchEnd,
          clockOut: forgotClockOut,
          notes: forgotNotes,
        }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        showNotification(data.error || "Failed to add manual time entry.", true);
      } else {
        showNotification(data.message || "Manual shift entry recorded successfully.");
        setIsForgotPanelOpen(false);
        // Reset form times
        setForgotClockIn(new Date().toISOString());
        setForgotLunchStart(null);
        setForgotLunchEnd(null);
        setForgotClockOut(null);
        fetchTimesheets();
      }
    } catch (err) {
      showNotification("Network error creating manual time entry.", true);
    } finally {
      setIsSubmittingForgot(false);
    }
  };

  // Quick preset filters
  const applyPreset = (preset: "today" | "week" | "month" | "lastMonth" | "all") => {
    const now = new Date();
    const todayStr = getLocalTodayString();
    setFilterOnlyFlagged(false);

    if (preset === "today") {
      setFilterFrom(todayStr);
      setFilterTo(todayStr);
    } else if (preset === "week") {
      const startOfWeek = new Date(now);
      const day = startOfWeek.getDay();
      const diff = startOfWeek.getDate() - day + (day === 0 ? -6 : 1); // Monday
      startOfWeek.setDate(diff);
      const fromStr = `${startOfWeek.getFullYear()}-${String(startOfWeek.getMonth() + 1).padStart(2, "0")}-${String(startOfWeek.getDate()).padStart(2, "0")}`;
      setFilterFrom(fromStr);
      setFilterTo(todayStr);
    } else if (preset === "lastMonth") {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      const fmt = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      setFilterFrom(fmt(first));
      setFilterTo(fmt(last));
    } else if (preset === "month") {
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      setFilterFrom(`${year}-${month}-01`);
      setFilterTo(todayStr);
    } else {
      setFilterFrom("");
      setFilterTo("");
      setFilterEmployeeId("all");
    }
  };

  // Sort handler for clicking headers or control
  const handleSort = (field: TimesheetSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      // Default dates and hours to descending (newest/highest first), names to ascending
      setSortDirection(field === "employee" ? "asc" : "desc");
    }
  };

  // Print the current (filtered) view. The browser's print dialog also offers "Save as PDF".
  const selectedEmployeeName =
    filterEmployeeId !== "all" ? employees.find((e) => e.id === filterEmployeeId)?.name ?? null : null;

  const handlePrint = () => {
    const previousTitle = document.title;
    // The document title becomes the default PDF file name.
    const range = formatRangeLabel(filterFrom, filterTo).replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
    const who = (selectedEmployeeName ?? "All-Employees").replace(/[^\w]+/g, "-");
    document.title = `Timesheet_${who}_${range}`;
    const restore = () => {
      document.title = previousTitle;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  // Sorted timesheet entries
  const sortedEntries = useMemo(() => {
    let list = [...entries];
    if (filterOnlyFlagged) {
      list = list.filter((e) => e.flaggedForRevision || e.isForgotten);
    }
    return list.sort((a, b) => {
      let comparison = 0;

      if (sortField === "employee") {
        comparison = a.employeeName.localeCompare(b.employeeName, undefined, { sensitivity: "base" });
      } else if (sortField === "hours") {
        comparison = (a.hours || 0) - (b.hours || 0);
      } else if (sortField === "status") {
        // Flagged for revision first (highest priority), then open, then completed
        const score = (entry: TimeEntry) =>
          entry.flaggedForRevision ? 4 : entry.isForgotten ? 3 : entry.isOpen ? 2 : 1;
        comparison = score(a) - score(b);
      } else {
        // Date / Clock-in time
        const timeA = new Date(a.clockIn).getTime();
        const timeB = new Date(b.clockIn).getTime();
        comparison = timeA - timeB;
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [entries, filterOnlyFlagged, sortField, sortDirection]);

  return (
    <div className="space-y-6">
      {/* Top Banner: Auto Clock-Out / Forgotten Shifts Alert */}
      {(flaggedRevisionCount > 0 || flaggedForgottenCount > 0) && (
        <div
          id="forgotten-shift-banner"
          className="p-4 rounded-xl bg-amber-950/70 border border-amber-800 text-amber-200 flex items-start gap-3 shadow-md"
        >
          <div className="p-2 rounded-lg bg-amber-900/60 text-amber-300 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <h4 className="text-sm font-bold text-amber-100">
              {flaggedRevisionCount || flaggedForgottenCount}{" "}
              {(flaggedRevisionCount || flaggedForgottenCount) === 1 ? "shift needs" : "shifts need"} your review
            </h4>
            <p className="text-sm text-amber-300/90 mt-1 leading-relaxed">
              These employees forgot to clock out and were clocked out automatically at 11:59 PM. Use{" "}
              <span className="font-semibold">Show only flagged</span> below, then{" "}
              <span className="font-semibold">Edit</span> the clock-out time or <span className="font-semibold">Resolve</span> to confirm.
            </p>
          </div>
        </div>
      )}

      {/* Notification Toast */}
      {notification && (
        <div
          className={`p-3 rounded-xl border text-sm flex items-center gap-2 animate-in fade-in ${
            notification.isError
              ? "bg-rose-950/80 border-rose-800 text-rose-300"
              : "bg-emerald-950/80 border-emerald-800 text-emerald-300"
          }`}
        >
          {notification.isError ? (
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          )}
          <span>{notification.text}</span>
        </div>
      )}

      {/* Summary strip + primary action */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900 border border-zinc-800 rounded-2xl px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <div>
            <div className="text-xs text-zinc-400">Total hours</div>
            <div className="text-2xl font-bold font-mono text-emerald-400">
              {totalHours.toFixed(2)} <span className="text-sm font-normal text-zinc-400">hrs</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Shifts shown</div>
            <div className="text-2xl font-bold font-mono text-zinc-100">{sortedEntries.length}</div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Working now</div>
            <div className="text-2xl font-bold font-mono text-zinc-100">
              {entries.filter((e) => e.isOpen && !e.isForgotten).length}
            </div>
          </div>
        </div>
        <button
          type="button"
          id="open-forgot-panel-btn"
          onClick={() => setIsForgotPanelOpen(!isForgotPanelOpen)}
          className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-semibold text-sm rounded-xl flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
        >
          <PlusCircle className="w-4 h-4" />
          <span>Add a missed shift</span>
        </button>
      </div>

      {/* MANUAL SHIFT / ENTRY PANEL */}
      {isForgotPanelOpen && (
        <div
          id="forgot-to-clock-in-panel"
          className="bg-zinc-900 border border-emerald-500/40 rounded-2xl p-6 shadow-xl animate-in slide-in-from-top-3"
        >
          <div className="flex items-center justify-between pb-4 border-b border-zinc-800 mb-4">
            <div>
              <h3 className="font-bold text-zinc-100 flex items-center gap-2 text-base">
                <PlusCircle className="w-5 h-5 text-emerald-400" />
                Add Manual Time Entry / Shift
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Add a complete shift or manual entry with Clock In, Lunch In/Out, and Clock Out times.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsForgotPanelOpen(false)}
              className="text-zinc-400 hover:text-zinc-200 p-1 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Non-blocking Amber Warning */}
          {forgotAmberWarning && (
            <div
              id="forgot-clockin-amber-warning"
              className="mb-4 p-3 rounded-xl bg-amber-950/70 border border-amber-800/80 text-amber-200 text-xs flex items-start gap-2.5 animate-in fade-in"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed">{forgotAmberWarning}</div>
            </div>
          )}

          <form onSubmit={handleSubmitForgot} className="space-y-4">
            {/* Employee Selector */}
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Select Employee <span className="text-rose-400">*</span>
              </label>
              <select
                id="forgot-employee-select"
                value={forgotEmpId}
                onChange={(e) => setForgotEmpId(e.target.value)}
                className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} {!emp.active ? "(Inactive)" : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Time Pickers Grid for all 4 Punches */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-zinc-950/50 p-4 rounded-xl border border-zinc-800/80">
              {/* 1. Clock In */}
              <div>
                <TimePicker12
                  id="forgot-clock-in-picker"
                  label="1. Clock-In Time *"
                  value={forgotClockIn}
                  onChange={(newIso) => setForgotClockIn(newIso || new Date().toISOString())}
                  allowClear={false}
                />
              </div>

              {/* 2. Lunch Start (Lunch In) */}
              <div>
                <TimePicker12
                  id="forgot-lunch-start-picker"
                  label="2. Lunch Start (Lunch In)"
                  value={forgotLunchStart}
                  onChange={(newIso) => setForgotLunchStart(newIso)}
                  allowClear={true}
                />
              </div>

              {/* 3. Lunch End (Lunch Out) */}
              <div>
                <TimePicker12
                  id="forgot-lunch-end-picker"
                  label="3. Lunch End (Lunch Out)"
                  value={forgotLunchEnd}
                  onChange={(newIso) => setForgotLunchEnd(newIso)}
                  allowClear={true}
                />
              </div>

              {/* 4. Clock Out */}
              <div>
                <TimePicker12
                  id="forgot-clock-out-picker"
                  label="4. Clock-Out Time"
                  value={forgotClockOut}
                  onChange={(newIso) => setForgotClockOut(newIso)}
                  allowClear={true}
                />
              </div>
            </div>

            {/* Optional Notes */}
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={forgotNotes}
                onChange={(e) => setForgotNotes(e.target.value)}
                placeholder="e.g. Manager added manual shift with lunch break"
                className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-3.5 py-2 text-sm text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => setIsForgotPanelOpen(false)}
                className="px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 bg-zinc-800 hover:bg-zinc-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                id="submit-manual-clock-in-btn"
                disabled={isSubmittingForgot}
                className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm shadow-emerald-950/40 cursor-pointer disabled:opacity-50 flex items-center gap-2"
              >
                {isSubmittingForgot ? (
                  "Saving Shift..."
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4" />
                    <span>Save Manual Shift</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* FILTERS */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="filter-from-date" className="block text-xs text-zinc-400 mb-1">From</label>
            <input
              type="date"
              id="filter-from-date"
              value={filterFrom}
              onChange={(e) => setFilterFrom(e.target.value)}
              className="bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="filter-to-date" className="block text-xs text-zinc-400 mb-1">To</label>
            <input
              type="date"
              id="filter-to-date"
              value={filterTo}
              onChange={(e) => setFilterTo(e.target.value)}
              className="bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="filter-employee-select" className="block text-xs text-zinc-400 mb-1">Employee</label>
            <select
              id="filter-employee-select"
              value={filterEmployeeId}
              onChange={(e) => setFilterEmployeeId(e.target.value)}
              className="bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:ring-1 focus:ring-emerald-500 min-w-[11rem]"
            >
              <option value="all">All employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          </div>
          <div className="ml-auto">
            <button
              type="button"
              id="print-timesheet-btn"
              onClick={handlePrint}
              disabled={isLoading}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-100 text-sm font-medium cursor-pointer flex items-center gap-2 border border-zinc-700/60"
            >
              <Printer className="w-4 h-4" />
              <span>Print{selectedEmployeeName ? ` ${selectedEmployeeName}` : ""}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-400 mr-1">Quick range:</span>
            <button
              type="button"
              onClick={() => applyPreset("today")}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer border border-zinc-700/60"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyPreset("week")}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer border border-zinc-700/60"
            >
              This week
            </button>
            <button
              type="button"
              onClick={() => applyPreset("month")}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer border border-zinc-700/60"
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => applyPreset("lastMonth")}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer border border-zinc-700/60"
            >
              Last month
            </button>
            <button
              type="button"
              onClick={() => applyPreset("all")}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer border border-zinc-700/60"
            >
              All time
            </button>
          {flaggedRevisionCount > 0 && (
            <button
              type="button"
              id="filter-needs-revision-btn"
              onClick={() => setFilterOnlyFlagged(!filterOnlyFlagged)}
              className={`ml-auto px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
                filterOnlyFlagged
                  ? "bg-amber-400 text-zinc-950"
                  : "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{filterOnlyFlagged ? "Showing flagged only (show all)" : `Show only flagged (${flaggedRevisionCount})`}</span>
            </button>
          )}
        </div>
      </div>

      {/* TIMESHEET TABLE */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-zinc-800/60 border-b border-zinc-800 text-xs font-semibold text-zinc-400 uppercase tracking-wider">
              <tr>
                {/* Employee Name Header with click to sort */}
                <th className="px-3 py-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort("employee")}
                    className="flex items-center gap-1.5 uppercase font-semibold text-zinc-300 hover:text-emerald-400 cursor-pointer transition-colors"
                  >
                    <span>Employee</span>
                    {sortField === "employee" ? (
                      sortDirection === "asc" ? <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-400" /> : <ArrowDownAZ className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
                    )}
                  </button>
                </th>

                {/* Date header with click to sort */}
                <th className="px-3 py-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort("date")}
                    className="flex items-center gap-1.5 uppercase font-semibold text-zinc-300 hover:text-emerald-400 cursor-pointer transition-colors"
                  >
                    <span>Date</span>
                    {sortField === "date" ? (
                      sortDirection === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-emerald-400" /> : <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-3.5">Clock In</th>

                <th className="px-3 py-3.5">Lunch Out</th>
                <th className="px-3 py-3.5">Lunch In</th>
                <th className="px-3 py-3.5">Clock Out</th>

                {/* Hours Header with click to sort */}
                <th className="px-3 py-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort("hours")}
                    className="flex items-center gap-1.5 uppercase font-semibold text-zinc-300 hover:text-emerald-400 cursor-pointer transition-colors"
                  >
                    <span>Hours</span>
                    {sortField === "hours" ? (
                      sortDirection === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-emerald-400" /> : <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
                    )}
                  </button>
                </th>

                {/* Status Header with click to sort */}
                <th className="px-3 py-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort("status")}
                    className="flex items-center gap-1.5 uppercase font-semibold text-zinc-300 hover:text-emerald-400 cursor-pointer transition-colors"
                  >
                    <span>Status & Tags</span>
                    {sortField === "status" ? (
                      sortDirection === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-emerald-400" /> : <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
                    )}
                  </button>
                </th>

                <th className="px-3 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-6 py-8 text-center text-zinc-400">
                    Loading timesheets...
                  </td>
                </tr>
              ) : sortedEntries.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-8 text-center text-zinc-400">
                    No time entries found for selected filters.
                  </td>
                </tr>
              ) : (
                sortedEntries.map((entry) => {
                  const isEditing = editingRowId === entry.id;

                  return (
                    <React.Fragment key={entry.id}>
                      <tr
                        id={`timesheet-row-${entry.id}`}
                        className={`transition-colors ${
                          entry.flaggedForRevision
                            ? "bg-amber-950/30 border-l-4 border-l-amber-500 hover:bg-amber-950/45"
                            : entry.isForgotten
                            ? "bg-rose-950/40 border-l-4 border-l-rose-500 hover:bg-rose-950/50"
                            : isEditing
                            ? "bg-zinc-800/60"
                            : "hover:bg-zinc-800/30"
                        }`}
                      >
                        {/* Employee Name */}
                        <td className="px-3 py-3.5 font-medium text-zinc-100">
                          <div className="flex items-center gap-2">
                            <span>{entry.employeeName}</span>
                            {!entry.employeeActive && (
                              <span className="text-[10px] text-zinc-500 bg-zinc-800 px-1.5 py-0.5 rounded">
                                Inactive
                              </span>
                            )}
                          </div>
                          {entry.notes && (
                            <div className="text-[11px] text-zinc-400 truncate max-w-[11rem] mt-0.5">
                              {entry.notes}
                            </div>
                          )}
                        </td>

                        {/* Date */}
                        <td className="px-3 py-3.5 whitespace-nowrap text-zinc-300">
                          {formatRowDate(entry.clockIn)}
                        </td>

                        {/* Clock In */}
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          {isEditing ? (
                            <TimePicker12
                              value={editData?.clockIn || null}
                              onChange={(val) =>
                                setEditData((prev) => (prev ? { ...prev, clockIn: val || "" } : null))
                              }
                              allowClear={false}
                            />
                          ) : (
                            <div className="flex flex-col">
                              <span className="font-mono text-zinc-200">
                                {formatTimeOnly(entry.clockIn)}
                              </span>
                              <LocationBadge location={entry.clockInLocation} latLng={entry.clockInLatLng} />
                              {entry.autoClockedIn && (
                                <span
                                  className="mt-0.5 w-fit px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-800/60 text-sky-300 text-[10px] font-semibold"
                                  title="The kiosk clocked this employee in automatically after they entered their PIN but did not tap Clock In."
                                >
                                  Auto
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Lunch Start */}
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          {isEditing ? (
                            <TimePicker12
                              value={editData?.lunchStart || null}
                              onChange={(val) =>
                                setEditData((prev) => (prev ? { ...prev, lunchStart: val } : null))
                              }
                              allowClear={true}
                            />
                          ) : (
                            <div className="flex flex-col">
                              <span className="font-mono text-zinc-300">
                                {entry.lunchStart ? formatTimeOnly(entry.lunchStart) : "--"}
                              </span>
                              {entry.lunchStart && (
                                <LocationBadge location={entry.lunchStartLocation} latLng={entry.lunchStartLatLng} />
                              )}
                            </div>
                          )}
                        </td>

                        {/* Lunch End */}
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          {isEditing ? (
                            <TimePicker12
                              value={editData?.lunchEnd || null}
                              onChange={(val) =>
                                setEditData((prev) => (prev ? { ...prev, lunchEnd: val } : null))
                              }
                              allowClear={true}
                            />
                          ) : (
                            <div className="flex flex-col">
                              <span className="font-mono text-zinc-300">
                                {entry.lunchEnd ? formatTimeOnly(entry.lunchEnd) : "--"}
                              </span>
                              {entry.lunchEnd && (
                                <LocationBadge location={entry.lunchEndLocation} latLng={entry.lunchEndLatLng} />
                              )}
                            </div>
                          )}
                        </td>

                        {/* Clock Out */}
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          {isEditing ? (
                            <TimePicker12
                              value={editData?.clockOut || null}
                              onChange={(val) =>
                                setEditData((prev) => (prev ? { ...prev, clockOut: val } : null))
                              }
                              allowClear={true}
                            />
                          ) : entry.clockOut ? (
                            <div className="flex flex-col">
                              <span className={`font-mono ${entry.flaggedForRevision ? "text-amber-300 font-bold" : "text-zinc-200"}`}>
                                {formatPunch(entry.clockOut, entry.clockIn)}
                              </span>
                              {entry.autoClockedOut && entry.flaggedForRevision ? (
                                <span className="text-[10px] text-amber-400 font-semibold mt-0.5">
                                  ⚡ Auto Clock-Out (11:59 PM)
                                </span>
                              ) : (
                                <LocationBadge location={entry.clockOutLocation} latLng={entry.clockOutLatLng} />
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-400 font-semibold italic text-xs">
                              {entry.isForgotten ? "Forgotten (Open)" : "Open (In Progress)"}
                            </span>
                          )}
                        </td>

                        {/* Total Hours */}
                        <td className="px-3 py-3.5 whitespace-nowrap font-mono font-bold">
                          {entry.clockOut ? (
                            <span className={entry.flaggedForRevision ? "text-amber-400" : "text-emerald-400"}>
                              {entry.hours.toFixed(2)}h
                            </span>
                          ) : (
                            <span className="text-zinc-500">--</span>
                          )}
                        </td>

                        {/* Status & Flags */}
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {/* Auto Clock-Out Flagged for Revision */}
                            {entry.autoClockedOut && entry.flaggedForRevision && (
                              <span
                                id={`auto-clockout-flagged-${entry.id}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-xs"
                                title="Automatically clocked out at 11:59 PM because the employee forgot to clock out. Edit the clock-out time or click Resolve."
                              >
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                Needs review
                              </span>
                            )}

                            {/* Auto Clock-Out Resolved */}
                            {entry.autoClockedOut && entry.revisionResolved && (
                              <span
                                id={`auto-clockout-resolved-${entry.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-950/80 text-emerald-300 border border-emerald-800/80"
                                title="Auto clocked out at 11:59 PM; manager has reviewed and confirmed this shift."
                              >
                                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                                Reviewed
                              </span>
                            )}

                            {/* Unclosed Forgotten Shift (Fallback if any) */}
                            {!entry.autoClockedOut && entry.isForgotten && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                                <AlertTriangle className="w-3 h-3 text-rose-400" />
                                Not clocked out
                              </span>
                            )}

                            {/* In Progress today */}
                            {entry.isOpen && !entry.isForgotten && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                On Shift Today
                              </span>
                            )}

                            {/* Manager Edited badge */}
                            {entry.isManualEdit && (
                              <span
                                id={`edited-badge-${entry.id}`}
                                className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-950/80 text-indigo-300 border border-indigo-800/80"
                                title="Edited manually by manager"
                              >
                                Edited
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="px-3 py-3.5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                id={`save-timesheet-${entry.id}`}
                                onClick={() => handleSaveEdit(entry.id)}
                                disabled={isSavingEdit}
                                className="p-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors cursor-pointer"
                                title="Save changes & resolve flag"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={handleCancelEdit}
                                className="p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 rounded-lg transition-colors cursor-pointer"
                                title="Cancel editing"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Quick resolve button for flagged shifts */}
                              {entry.flaggedForRevision && (
                                <button
                                  type="button"
                                  id={`resolve-revision-${entry.id}`}
                                  disabled={isResolvingId === entry.id}
                                  onClick={() => handleResolveRevision(entry.id)}
                                  className="px-2.5 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 hover:text-white border border-amber-500/40 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                                  title="Confirm 11:59 PM time and resolve flag"
                                >
                                  <Check className="w-3.5 h-3.5 text-amber-400" />
                                  <span>{isResolvingId === entry.id ? "Resolving..." : "Resolve"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                id={`edit-timesheet-${entry.id}`}
                                onClick={() => handleStartEdit(entry)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                  entry.flaggedForRevision
                                    ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 hover:text-white border border-amber-500/40"
                                    : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white"
                                }`}
                                title={entry.flaggedForRevision ? "Revise clock-out time" : "Edit times"}
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                id={`delete-timesheet-${entry.id}`}
                                onClick={() => setDeleteTarget(entry)}
                                className="p-1.5 bg-zinc-800 hover:bg-rose-900/60 text-zinc-400 hover:text-rose-300 rounded-lg transition-colors cursor-pointer"
                                title="Delete entry"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* Inline error row if editing fails validation */}
                      {isEditing && editError && (
                        <tr className="bg-rose-950/60 border-b border-rose-900">
                          <td colSpan={9} className="px-4 py-2 text-xs text-rose-300 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            <span>{editError}</span>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CUSTOM IN-APP CONFIRMATION MODAL FOR ROW DELETION */}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Timesheet Entry?"
        description={`Are you sure you want to delete this time entry for ${
          deleteTarget?.employeeName
        } on ${deleteTarget ? format12HourTime(deleteTarget.clockIn) : ""}? This action cannot be undone.`}
        confirmText={isDeleting ? "Deleting..." : "Delete Entry"}
        cancelText="Keep Entry"
        isDanger={true}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <PrintableTimesheet
        entries={sortedEntries}
        filterFrom={filterFrom}
        filterTo={filterTo}
        employeeName={selectedEmployeeName}
        onlyFlagged={filterOnlyFlagged}
      />
    </div>
  );
};
