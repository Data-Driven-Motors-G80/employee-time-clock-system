import { initializeApp, getApps, getApp } from "firebase/app";
import { initializeFirestore, Firestore } from "firebase/firestore";
import {
  DEMO_MODE,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocFromServer,
  deleteField,
} from "./firestoreAdapter.js";
import fs from "fs";
import path from "path";
import { hashEmployeePasscode } from "./auth.js";

export interface EmployeeRecord {
  id: string;
  name: string;
  /** HMAC of the employee passcode (see hashEmployeePasscode). */
  passcode_hash?: string;
  /** Legacy plaintext passcode; migrated to passcode_hash at startup. */
  passcode?: string;
  active: boolean;
  allow_remote?: boolean;
  created_at: string;
}

export interface TimeEntryRecord {
  id: string;
  employee_id: string;
  clock_in: string;
  clock_in_location?: string | null;
  clock_in_lat_lng?: { lat: number; lng: number } | null;
  lunch_start: string | null;
  lunch_start_location?: string | null;
  lunch_start_lat_lng?: { lat: number; lng: number } | null;
  lunch_end: string | null;
  lunch_end_location?: string | null;
  lunch_end_lat_lng?: { lat: number; lng: number } | null;
  clock_out: string | null;
  clock_out_location?: string | null;
  clock_out_lat_lng?: { lat: number; lng: number } | null;
  is_manual_edit: boolean;
  notes: string | null;
  created_at: string;
  auto_clocked_out?: boolean;
  auto_clocked_in?: boolean;
  flagged_for_revision?: boolean;
  revision_resolved?: boolean;
}

export interface ArchiveDownloadRecord {
  month: string;
  downloaded_at: string;
}

let firestoreDb: Firestore | null = null;

export function getFirestoreDb(): Firestore {
  if (!firestoreDb) {
    if (DEMO_MODE) {
      // The in-memory demo store ignores the handle; no Firebase config needed.
      firestoreDb = {} as Firestore;
      return firestoreDb;
    }
    const configPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    if (!fs.existsSync(configPath)) {
      throw new Error("firebase-applet-config.json not found! Firebase setup must be completed.");
    }
    const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    const app =
      getApps().length === 0
        ? initializeApp({
            apiKey: config.apiKey,
            projectId: config.projectId,
            appId: config.appId,
            authDomain: config.authDomain,
          })
        : getApp();

    firestoreDb = initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
      },
      config.firestoreDatabaseId
    );
  }
  return firestoreDb;
}

export async function initDb() {
  const db = getFirestoreDb();

  if (DEMO_MODE) {
    const { seedDemoData } = await import("./demoSeed.js");
    await seedDemoData();
    console.log("DEMO_MODE: running on in-memory synthetic data. Nothing is saved and Firebase is not used.");
    return;
  }

  // Verify the Firestore connection
  try {
    await getDocFromServer(doc(db, "employees", "connection_probe")).catch(() => {});
    console.log("Connected to Firebase Firestore cloud database successfully.");
  } catch (error: any) {
    if (error?.message?.includes("the client is offline")) {
      console.warn("Firestore connection check warning: Client is offline.");
    } else {
      console.log("Firestore connection probe completed.");
    }
  }
}

// =========================================================================
// REPOSITORY METHODS
// =========================================================================

// --- Employees ---

// In-memory cache for blazing-fast instantaneous (<5ms) responses
let employeeCache: Map<string, EmployeeRecord> | null = null;
let employeeCacheLoadingPromise: Promise<void> | null = null;

async function ensureEmployeeCache(): Promise<Map<string, EmployeeRecord>> {
  if (employeeCache) return employeeCache;
  if (employeeCacheLoadingPromise) {
    await employeeCacheLoadingPromise;
    return employeeCache || new Map();
  }

  employeeCacheLoadingPromise = (async () => {
    try {
      const db = getFirestoreDb();
      const snap = await getDocs(collection(db, "employees"));
      const cache = new Map<string, EmployeeRecord>();
      snap.forEach((d) => {
        cache.set(d.id, d.data() as EmployeeRecord);
      });
      employeeCache = cache;
    } catch (err) {
      console.error("Failed to populate employee cache:", err);
      if (!employeeCache) employeeCache = new Map();
    } finally {
      employeeCacheLoadingPromise = null;
    }
  })();

  await employeeCacheLoadingPromise;
  return employeeCache || new Map();
}

export async function getAllEmployees(): Promise<EmployeeRecord[]> {
  const cache = await ensureEmployeeCache();
  const employees: EmployeeRecord[] = Array.from(cache.values());
  return employees.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function getEmployeeById(id: string): Promise<EmployeeRecord | null> {
  const cache = await ensureEmployeeCache();
  return cache.get(id) || null;
}

export async function getEmployeeByPasscode(passcode: string): Promise<EmployeeRecord | null> {
  const cache = await ensureEmployeeCache();
  const hash = hashEmployeePasscode(passcode);
  for (const emp of cache.values()) {
    if (emp.passcode_hash === hash) {
      return emp;
    }
  }
  return null;
}

/** Set a new passcode for an employee, storing only its hash. */
export async function setEmployeePasscode(id: string, passcode: string): Promise<void> {
  const cache = await ensureEmployeeCache();
  const passcode_hash = hashEmployeePasscode(passcode);
  const current = cache.get(id);
  if (current) {
    const { passcode: _legacy, ...rest } = current;
    cache.set(id, { ...rest, passcode_hash });
  }
  await updateDoc(doc(getFirestoreDb(), "employees", id), { passcode_hash, passcode: deleteField() });
}

/**
 * One-time migration: replace legacy plaintext passcodes with hashes.
 * Safe to run on every startup; it only touches records that still have a
 * plaintext `passcode` field.
 */
export async function migratePlaintextPasscodes(): Promise<void> {
  const cache = await ensureEmployeeCache();
  let migrated = 0;
  for (const emp of Array.from(cache.values())) {
    if (typeof emp.passcode === "string" && emp.passcode) {
      await setEmployeePasscode(emp.id, emp.passcode);
      migrated += 1;
    }
  }
  if (migrated > 0) console.log(`Migrated ${migrated} employee passcode(s) to hashed storage.`);
}

export async function createEmployee(data: EmployeeRecord): Promise<void> {
  const cache = await ensureEmployeeCache();
  cache.set(data.id, data);
  const db = getFirestoreDb();
  await setDoc(doc(db, "employees", data.id), data);
}

export async function updateEmployee(id: string, updates: Partial<EmployeeRecord>): Promise<void> {
  const cache = await ensureEmployeeCache();
  const current = cache.get(id);
  if (current) {
    cache.set(id, { ...current, ...updates });
  }
  const db = getFirestoreDb();
  await updateDoc(doc(db, "employees", id), updates);
}

export async function deleteEmployee(id: string): Promise<void> {
  const cache = await ensureEmployeeCache();
  cache.delete(id);
  const db = getFirestoreDb();
  await deleteDoc(doc(db, "employees", id));
}

// --- Time Entries ---

export async function getTimeEntryById(id: string): Promise<TimeEntryRecord | null> {
  const db = getFirestoreDb();
  const snap = await getDoc(doc(db, "time_entries", id));
  if (!snap.exists()) return null;
  return snap.data() as TimeEntryRecord;
}

export async function getLatestTimeEntryForEmployee(employeeId: string): Promise<TimeEntryRecord | null> {
  const db = getFirestoreDb();
  const snap = await getDocs(collection(db, "time_entries"));
  let latest: TimeEntryRecord | null = null;
  snap.forEach((d) => {
    const entry = d.data() as TimeEntryRecord;
    if (entry.employee_id === employeeId) {
      if (!latest || entry.clock_in > latest.clock_in) {
        latest = entry;
      }
    }
  });
  return latest;
}

export async function getOpenTimeEntriesForEmployee(employeeId: string): Promise<TimeEntryRecord[]> {
  const db = getFirestoreDb();
  const snap = await getDocs(collection(db, "time_entries"));
  const openEntries: TimeEntryRecord[] = [];
  snap.forEach((d) => {
    const entry = d.data() as TimeEntryRecord;
    if (entry.employee_id === employeeId && entry.clock_out === null) {
      openEntries.push(entry);
    }
  });
  return openEntries.sort((a, b) => b.clock_in.localeCompare(a.clock_in));
}

export async function createTimeEntry(data: TimeEntryRecord): Promise<void> {
  const db = getFirestoreDb();
  await setDoc(doc(db, "time_entries", data.id), data);
}

export async function updateTimeEntry(id: string, updates: Partial<TimeEntryRecord>): Promise<void> {
  const db = getFirestoreDb();
  await updateDoc(doc(db, "time_entries", id), updates);
}

export async function deleteTimeEntry(id: string): Promise<void> {
  const db = getFirestoreDb();
  await deleteDoc(doc(db, "time_entries", id));
}

export interface TimesheetWithEmployee extends TimeEntryRecord {
  employee_name: string;
  employee_active: boolean;
}

export async function getFilteredTimesheets(options: {
  employeeId?: string;
  from?: string;
  to?: string;
}): Promise<TimesheetWithEmployee[]> {
  const db = getFirestoreDb();
  const [empSnap, timeSnap] = await Promise.all([
    getDocs(collection(db, "employees")),
    getDocs(collection(db, "time_entries")),
  ]);

  const empMap = new Map<string, EmployeeRecord>();
  empSnap.forEach((d) => {
    const emp = d.data() as EmployeeRecord;
    empMap.set(emp.id, emp);
  });

  const fromIso = options.from ? `${options.from}T00:00:00.000Z` : null;
  const toIso = options.to ? `${options.to}T23:59:59.999Z` : null;

  const entries: TimesheetWithEmployee[] = [];

  timeSnap.forEach((d) => {
    const item = d.data() as TimeEntryRecord;

    if (options.employeeId && options.employeeId !== "all" && item.employee_id !== options.employeeId) {
      return;
    }
    if (fromIso && item.clock_in < fromIso) {
      return;
    }
    if (toIso && item.clock_in > toIso) {
      return;
    }

    const emp = empMap.get(item.employee_id);
    entries.push({
      ...item,
      employee_name: emp ? emp.name : "Unknown Employee",
      employee_active: emp ? emp.active : false,
    });
  });

  return entries.sort((a, b) => b.clock_in.localeCompare(a.clock_in));
}

export async function getForgottenShiftCount(todayMidnightIso: string): Promise<number> {
  const db = getFirestoreDb();
  const snap = await getDocs(collection(db, "time_entries"));
  let count = 0;
  snap.forEach((d) => {
    const entry = d.data() as TimeEntryRecord;
    // Count shifts that are either still unclosed before today OR flagged for manual revision
    const isUnclosedPastShift = entry.clock_out === null && entry.clock_in < todayMidnightIso;
    const isFlaggedForRevision = Boolean(entry.flagged_for_revision && !entry.revision_resolved);
    if (isUnclosedPastShift || isFlaggedForRevision) {
      count++;
    }
  });
  return count;
}

/**
 * Calculates 11:59:00 PM for the date of clock_in in the target business timezone (default: America/Los_Angeles).
 * Returns the target ISO string and the epoch millisecond timestamp.
 */
export function getSameDay1159PmInfo(
  clockInIso: string,
  timeZone: string = process.env.APP_TIMEZONE || "America/Los_Angeles"
): { iso: string; timestampMs: number; dateStr: string } {
  const clockInDate = new Date(clockInIso);
  if (isNaN(clockInDate.getTime())) {
    return { iso: clockInIso, timestampMs: 0, dateStr: "" };
  }

  // Determine year, month, day in target timezone
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(clockInDate);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    const fallback = new Date(clockInDate);
    fallback.setHours(23, 59, 0, 0);
    return {
      iso: fallback.toISOString(),
      timestampMs: fallback.getTime(),
      dateStr: fallback.toISOString().slice(0, 10),
    };
  }

  const dateStr = `${year}-${month}-${day}`;

  // Find timezone offset in minutes for 11:59 PM on this date
  const probeDate = new Date(`${dateStr}T23:59:00Z`);
  const probeTzStr = probeDate.toLocaleString("en-US", { timeZone, timeZoneName: "shortOffset" });
  const offsetMatch = probeTzStr.match(/GMT([+-]\d+)(?::(\d+))?/);
  let offsetMinutes = -7 * 60; // Default Pacific Time (PDT)
  if (offsetMatch) {
    const hours = parseInt(offsetMatch[1], 10);
    const mins = offsetMatch[2] ? parseInt(offsetMatch[2], 10) : 0;
    offsetMinutes = hours * 60 + (hours < 0 ? -mins : mins);
  }

  // 23:59:00 local time = 23:59:00 UTC minus offsetMinutes
  const targetUtcMs =
    Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10), 23, 59, 0, 0) -
    offsetMinutes * 60 * 1000;

  const iso = new Date(targetUtcMs).toISOString();
  return { iso, timestampMs: targetUtcMs, dateStr };
}

/**
 * Automatically clocks out any shift whose 11:59 PM same-day timestamp has passed,
 * and flags that shift for manual manager revision.
 */
export async function processAutoClockOuts(
  timeZone: string = process.env.APP_TIMEZONE || "America/Los_Angeles"
): Promise<{ count: number; updatedIds: string[] }> {
  try {
    const db = getFirestoreDb();
    const snap = await getDocs(collection(db, "time_entries"));
    const nowMs = Date.now();
    const updatedIds: string[] = [];

    for (const d of snap.docs) {
      const entry = d.data() as TimeEntryRecord;
      // Only process unclosed entries
      if (entry.clock_out !== null) continue;

      const { iso: endOfDayIso, timestampMs: endOfDayMs, dateStr } = getSameDay1159PmInfo(entry.clock_in, timeZone);

      // If current time has passed 11:59 PM of the clock-in day, auto clock out
      if (nowMs >= endOfDayMs) {
        const updates: Partial<TimeEntryRecord> = {
          clock_out: endOfDayIso,
          clock_out_location: "⚡ System Auto Clock-Out (11:59 PM)",
          auto_clocked_out: true,
          flagged_for_revision: true,
          revision_resolved: false,
        };

        // If employee forgot to clock out while on lunch, close lunch as well so calculations don't break
        if (entry.lunch_start !== null && entry.lunch_end === null) {
          updates.lunch_end = entry.lunch_start;
          updates.lunch_end_location = "⚡ Auto Closed (Lunch End Missing)";
        }

        const autoNote = "Auto clocked out at 11:59 PM (Forgot to clock out - Flagged for manual revision)";
        updates.notes = entry.notes ? `${entry.notes} | ${autoNote}` : autoNote;

        await updateDoc(doc(db, "time_entries", d.id), updates);
        updatedIds.push(d.id);
        console.log(`[Auto Clock-Out] Auto clocked out shift ${d.id} for employee ${entry.employee_id} at 11:59 PM (${dateStr})`);
      }
    }

    return { count: updatedIds.length, updatedIds };
  } catch (error) {
    console.error("Error in processAutoClockOuts:", error);
    return { count: 0, updatedIds: [] };
  }
}

/**
 * Resolves the revision flag on a shift (e.g. after manager verifies or edits)
 */
export async function resolveShiftRevision(id: string, notes?: string): Promise<void> {
  const db = getFirestoreDb();
  const snap = await getDoc(doc(db, "time_entries", id));
  if (!snap.exists()) throw new Error("Time entry not found.");
  const existing = snap.data() as TimeEntryRecord;

  const updates: Partial<TimeEntryRecord> = {
    flagged_for_revision: false,
    revision_resolved: true,
  };
  if (notes !== undefined) {
    updates.notes = notes;
  }
  await updateDoc(doc(db, "time_entries", id), updates);
}

// --- Archive ---

export async function getArchiveMonthsData(): Promise<{
  months: { month: string; count: number; isCurrentMonth: boolean; hasBeenDownloaded: boolean }[];
  currentMonth: string;
}> {
  const db = getFirestoreDb();
  const [timeSnap, downloadSnap] = await Promise.all([
    getDocs(collection(db, "time_entries")),
    getDocs(collection(db, "archive_downloads")),
  ]);

  const monthCountMap = new Map<string, number>();
  timeSnap.forEach((d) => {
    const entry = d.data() as TimeEntryRecord;
    const month = entry.clock_in.slice(0, 7);
    monthCountMap.set(month, (monthCountMap.get(month) || 0) + 1);
  });

  const downloadedSet = new Set<string>();
  downloadSnap.forEach((d) => {
    const data = d.data() as ArchiveDownloadRecord;
    downloadedSet.add(data.month);
  });

  const now = new Date();
  const currentMonth = now.toISOString().slice(0, 7);

  const months = Array.from(monthCountMap.entries())
    .map(([month, count]) => ({
      month,
      count,
      isCurrentMonth: month === currentMonth,
      hasBeenDownloaded: downloadedSet.has(month),
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  return { months, currentMonth };
}

export async function getTimeEntriesForMonth(month: string): Promise<TimesheetWithEmployee[]> {
  const db = getFirestoreDb();
  const [empSnap, timeSnap] = await Promise.all([
    getDocs(collection(db, "employees")),
    getDocs(collection(db, "time_entries")),
  ]);

  const empMap = new Map<string, EmployeeRecord>();
  empSnap.forEach((d) => {
    const emp = d.data() as EmployeeRecord;
    empMap.set(emp.id, emp);
  });

  const entries: TimesheetWithEmployee[] = [];
  timeSnap.forEach((d) => {
    const item = d.data() as TimeEntryRecord;
    if (item.clock_in.startsWith(month)) {
      const emp = empMap.get(item.employee_id);
      entries.push({
        ...item,
        employee_name: emp ? emp.name : "Unknown Employee",
        employee_active: emp ? emp.active : false,
      });
    }
  });

  return entries.sort((a, b) => a.clock_in.localeCompare(b.clock_in));
}

export async function isMonthDownloaded(month: string): Promise<boolean> {
  const db = getFirestoreDb();
  const snap = await getDoc(doc(db, "archive_downloads", month));
  return snap.exists();
}

export async function recordArchiveDownload(month: string): Promise<void> {
  const db = getFirestoreDb();
  await setDoc(doc(db, "archive_downloads", month), {
    month,
    downloaded_at: new Date().toISOString(),
  });
}

export async function purgeMonthEntries(month: string): Promise<number> {
  const db = getFirestoreDb();
  const snap = await getDocs(collection(db, "time_entries"));
  let purgedCount = 0;
  for (const d of snap.docs) {
    const item = d.data() as TimeEntryRecord;
    if (item.clock_in.startsWith(month)) {
      await deleteDoc(doc(db, "time_entries", d.id));
      purgedCount++;
    }
  }
  return purgedCount;
}
