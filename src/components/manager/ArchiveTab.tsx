import React, { useState, useEffect } from "react";
import { Download, Trash2, Archive, CheckCircle2, AlertCircle, Info, Calendar, Printer, ArrowUpDown } from "lucide-react";
import { ArchiveMonth, TimeEntry } from "../../types";
import { PrintableTimesheet } from "./PrintableTimesheet";
import { ConfirmModal } from "../common/ConfirmModal";
import { managerFetch, safeJsonParse } from "../../utils/managerAuth";

export const ArchiveTab: React.FC = () => {
  const [months, setMonths] = useState<ArchiveMonth[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [currentMonthStr, setCurrentMonthStr] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Download state: tracks which months have been downloaded in this session as well
  const [downloadedMonths, setDownloadedMonths] = useState<Set<string>>(new Set());
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  // Export ordering (applies to both the printed report and the CSV)
  const [sortBy, setSortBy] = useState<"date" | "employee">("employee");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");

  // Printable report state
  const [printEntries, setPrintEntries] = useState<TimeEntry[] | null>(null);
  const [isPreparingPrint, setIsPreparingPrint] = useState<boolean>(false);

  // Purge modal state
  const [isPurgeModalOpen, setIsPurgeModalOpen] = useState<boolean>(false);
  const [isPurging, setIsPurging] = useState<boolean>(false);

  // Status notification
  const [notification, setNotification] = useState<{ text: string; isError?: boolean } | null>(null);

  const showNotification = (text: string, isError = false) => {
    setNotification({ text, isError });
    setTimeout(() => setNotification(null), 4500);
  };

  const fetchMonths = async () => {
    setIsLoading(true);
    try {
      const res = await managerFetch("/api/manager/archive/months");
      const data = await safeJsonParse(res);
      if (res.ok) {
        setMonths(data.months || []);
        setCurrentMonthStr(data.currentMonth || "");

        // Collect pre-downloaded months from server
        const preDownloaded = new Set<string>();
        (data.months || []).forEach((m: ArchiveMonth) => {
          if (m.hasBeenDownloaded) preDownloaded.add(m.month);
        });
        setDownloadedMonths(preDownloaded);

        if (data.months?.length > 0 && !selectedMonth) {
          setSelectedMonth(data.months[0].month);
        }
      } else {
        showNotification(data.error || "Failed to load archive months.", true);
      }
    } catch (err) {
      console.error("Failed to load archive months", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchMonths();
  }, []);

  const selectedMonthData = months.find((m) => m.month === selectedMonth);
  const isCurrentMonth = selectedMonth === currentMonthStr;
  const isDownloaded = downloadedMonths.has(selectedMonth);

  // Format month for display e.g. "2026-08" -> "August 2026"
  const formatMonthLabel = (monthStr: string) => {
    if (!monthStr) return "";
    const [year, month] = monthStr.split("-");
    const date = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1);
    return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  };

  // Trigger CSV Download
  const handleDownloadCsv = async () => {
    if (!selectedMonth) return;

    setIsDownloading(true);
    try {
      const res = await managerFetch(
        `/api/manager/archive/export?month=${selectedMonth}&sortBy=${sortBy}&order=${sortOrder}`
      );

      if (!res.ok) {
        const data = await safeJsonParse(res);
        showNotification(data.error || "Failed to generate CSV export.", true);
        return;
      }

      // Read blob and trigger client download
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `timesheets-${selectedMonth}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      // Mark month as downloaded
      setDownloadedMonths((prev) => new Set(prev).add(selectedMonth));
      showNotification(`Timesheets for ${formatMonthLabel(selectedMonth)} exported successfully.`);
    } catch (err) {
      showNotification("Network error during CSV export.", true);
    } finally {
      setIsDownloading(false);
    }
  };

  // Print / Save as PDF: same per-employee report as the Timesheets tab
  const handlePrintReport = async () => {
    if (!selectedMonth) return;
    setIsPreparingPrint(true);
    try {
      const res = await managerFetch(`/api/manager/archive/entries?month=${selectedMonth}`);
      const data = await safeJsonParse(res);
      if (!res.ok) {
        showNotification(data.error || "Failed to load entries for printing.", true);
        return;
      }
      setPrintEntries(data.entries || []);
    } catch (err) {
      showNotification("Network error while preparing the report.", true);
    } finally {
      setIsPreparingPrint(false);
    }
  };

  // Open the print dialog once the report has rendered, then record the export.
  useEffect(() => {
    if (!printEntries || !selectedMonth) return;
    const month = selectedMonth;
    const previousTitle = document.title;
    document.title = `Timesheets_${month}_by-${sortBy}`;
    const finish = async () => {
      window.removeEventListener("afterprint", finish);
      document.title = previousTitle;
      setPrintEntries(null);
      try {
        const res = await managerFetch("/api/manager/archive/mark-exported", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ month }),
        });
        if (res.ok) {
          setDownloadedMonths((prev) => new Set(prev).add(month));
          showNotification(`Report for ${formatMonthLabel(month)} opened for printing. This month can now be purged.`);
        }
      } catch {
        /* the purge guard simply stays locked if this fails */
      }
    };
    window.addEventListener("afterprint", finish);
    const timer = window.setTimeout(() => window.print(), 100);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
      document.title = previousTitle;
    };
  }, [printEntries]);

  // Purge month entries
  const handleConfirmPurge = async () => {
    if (!selectedMonth) return;

    setIsPurging(true);
    try {
      const res = await managerFetch("/api/manager/archive/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: selectedMonth }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        showNotification(data.error || "Failed to purge entries.", true);
      } else {
        showNotification(data.message || `Entries for ${formatMonthLabel(selectedMonth)} purged.`);
        setIsPurgeModalOpen(false);
        fetchMonths();
      }
    } catch (err) {
      showNotification("Network error while purging entries.", true);
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Notification */}
      {notification && (
        <div
          className={`p-3 rounded-xl border text-sm flex items-center gap-2 animate-in fade-in ${
            notification.isError
              ? "bg-rose-950/80 border-rose-800 text-rose-300"
              : "bg-emerald-950/80 border-emerald-800 text-emerald-300"
          }`}
        >
          {notification.isError ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          )}
          <span>{notification.text}</span>
        </div>
      )}

      {/* Overview Info Banner */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5 shadow-sm flex items-start gap-3 text-xs text-zinc-400">
        <Info className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h4 className="font-semibold text-zinc-200">Database Maintenance & Safety Workflow</h4>
          <p className="leading-relaxed">
            To keep the database fast and compliant over time, completed past months can be purged
            only <strong>after</strong> exporting the month (CSV download, or Print / Save as PDF). The active, current month is protected
            and cannot be deleted until it concludes.
          </p>
        </div>
      </div>

      {/* Month Selection & Actions Card */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-lg space-y-6">
        <div>
          <label className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-2">
            Select Month to Export or Purge
          </label>

          {isLoading ? (
            <div className="text-zinc-400 text-sm py-2">Loading available months...</div>
          ) : months.length === 0 ? (
            <div className="text-zinc-400 text-sm py-4">No timesheet records recorded yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {months.map((m) => {
                const isSelected = m.month === selectedMonth;
                const wasDownloaded = downloadedMonths.has(m.month);

                return (
                  <button
                    key={m.month}
                    type="button"
                    onClick={() => setSelectedMonth(m.month)}
                    className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                      isSelected
                        ? "bg-zinc-800 border-emerald-500/80 shadow-md ring-1 ring-emerald-500/30"
                        : "bg-zinc-900/80 hover:bg-zinc-850 border-zinc-800 text-zinc-300"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-zinc-400" />
                        {formatMonthLabel(m.month)}
                      </span>
                      {m.isCurrentMonth && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 font-medium">
                          Current
                        </span>
                      )}
                    </div>

                    <div className="mt-3 pt-2 border-t border-zinc-800/80 flex items-center justify-between text-xs text-zinc-400">
                      <span>{m.count} time entries</span>
                      {wasDownloaded ? (
                        <span className="text-emerald-400 flex items-center gap-1 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Exported
                        </span>
                      ) : (
                        <span className="text-zinc-500">Not exported</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Month Details & Operations */}
        {selectedMonthData && (
          <div className="pt-6 border-t border-zinc-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-zinc-950/60 border border-zinc-800 rounded-xl p-4">
              <div>
                <h4 className="text-base font-bold text-zinc-100">
                  {formatMonthLabel(selectedMonth)}
                </h4>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Contains {selectedMonthData.count} timesheet records.
                  {isCurrentMonth && " (In progress — cannot be purged until month ends)."}
                </p>
              </div>

              <div className="flex flex-col gap-3 sm:items-end">
              {/* Sort order for the printed report and the CSV */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400" id="archive-sort-controls">
                <ArrowUpDown className="w-4 h-4 text-zinc-500" />
                <span className="font-medium">Sort by</span>
                <div className="flex rounded-lg border border-zinc-700 overflow-hidden">
                  {(["employee", "date"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      id={`archive-sort-${key}`}
                      onClick={() => setSortBy(key)}
                      aria-pressed={sortBy === key}
                      className={`px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                        sortBy === key ? "bg-zinc-700 text-zinc-100" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {key === "employee" ? "Employee" : "Date"}
                    </button>
                  ))}
                </div>
                <div className="flex rounded-lg border border-zinc-700 overflow-hidden">
                  {(["asc", "desc"] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      id={`archive-order-${dir}`}
                      onClick={() => setSortOrder(dir)}
                      aria-pressed={sortOrder === dir}
                      className={`px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                        sortOrder === dir ? "bg-zinc-700 text-zinc-100" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {sortBy === "date"
                        ? dir === "asc" ? "Oldest first" : "Newest first"
                        : dir === "asc" ? "A to Z" : "Z to A"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* 1. Download CSV Button */}
                <button
                  type="button"
                  id="download-csv-btn"
                  onClick={handleDownloadCsv}
                  disabled={isDownloading}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-medium text-xs transition-all shadow-md shadow-emerald-950/40 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  <span>{isDownloading ? "Generating CSV..." : "Download CSV"}</span>
                </button>

                {/* 1b. Printable report (same layout as the Timesheets print) */}
                <button
                  type="button"
                  id="print-archive-btn"
                  onClick={handlePrintReport}
                  disabled={isPreparingPrint}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 font-medium text-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" />
                  <span>{isPreparingPrint ? "Preparing..." : "Print / Save as PDF"}</span>
                </button>

                {/* 2. Purge Button (Guarded: enabled ONLY after download AND not current month) */}
                <button
                  type="button"
                  id="purge-month-btn"
                  disabled={!isDownloaded || isCurrentMonth}
                  onClick={() => setIsPurgeModalOpen(true)}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium text-xs transition-all ${
                    isDownloaded && !isCurrentMonth
                      ? "bg-rose-950/80 hover:bg-rose-900 border border-rose-800 text-rose-200 shadow-sm cursor-pointer"
                      : "bg-zinc-800 text-zinc-500 border border-zinc-700/60 cursor-not-allowed opacity-60"
                  }`}
                  title={
                    !isDownloaded
                      ? "Export this month first (CSV or Print / Save as PDF) before purging entries."
                      : isCurrentMonth
                      ? "The current in-progress month cannot be purged."
                      : "Purge this month's entries from the database."
                  }
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete this month's entries</span>
                </button>
              </div>
              </div>
            </div>

            {/* Explain why purge is disabled if needed */}
            <div className="text-[11px] text-zinc-500 space-y-1">
              {!isDownloaded && (
                <p className="flex items-center gap-1 text-amber-400/90">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  Deletion is disabled until you download the CSV export for {formatMonthLabel(selectedMonth)}.
                </p>
              )}
              {isCurrentMonth && (
                <p className="flex items-center gap-1 text-zinc-400">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  This is the active month. Deletion is blocked for current shifts.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* CUSTOM IN-APP CONFIRMATION MODAL FOR MONTH PURGE */}
      <ConfirmModal
        isOpen={isPurgeModalOpen}
        title={`Permanently Purge ${formatMonthLabel(selectedMonth)}?`}
        description={`This will permanently delete all ${selectedMonthData?.count} time entries for ${formatMonthLabel(
          selectedMonth
        )} from the database. You have already exported this month. This action cannot be reversed.`}
        confirmText={isPurging ? "Purging..." : "Yes, Purge This Month"}
        cancelText="Cancel"
        isDanger={true}
        onConfirm={handleConfirmPurge}
        onCancel={() => setIsPurgeModalOpen(false)}
      />

      {printEntries && (
        <PrintableTimesheet
          entries={printEntries}
          filterFrom=""
          filterTo=""
          periodLabel={formatMonthLabel(selectedMonth)}
          employeeName={null}
          onlyFlagged={false}
          sortBy={sortBy}
          order={sortOrder}
        />
      )}
    </div>
  );
};
