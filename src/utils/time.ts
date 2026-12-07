import { Parsed12HourTime } from "../types";

/**
 * Formats an ISO date string into a user-friendly 12-hour string: "MM/DD/YYYY, h:mm A"
 */
export function format12HourTime(isoString: string | null | undefined): string {
  if (!isoString) return "--:--";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "--:--";

  return date.toLocaleString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/**
 * Formats only the time portion in 12-hour format: "8:30 AM"
 */
export function formatTimeOnly(isoString: string | null | undefined): string {
  if (!isoString) return "--:--";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "--:--";

  return date.toLocaleString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/**
 * Converts an ISO string into 12-hour components: { date: YYYY-MM-DD, hour: 1-12, minute: 0-59, ampm: 'AM'|'PM' }
 */
export function isoTo12HourComponents(isoString: string | null | undefined): Parsed12HourTime {
  const d = isoString ? new Date(isoString) : new Date();
  const safeDate = isNaN(d.getTime()) ? new Date() : d;

  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, "0");
  const day = String(safeDate.getDate()).padStart(2, "0");
  const dateStr = `${year}-${month}-${day}`;

  let rawHours = safeDate.getHours();
  const ampm: "AM" | "PM" = rawHours >= 12 ? "PM" : "AM";
  rawHours = rawHours % 12;
  const hour = rawHours ? rawHours : 12; // 0 becomes 12
  const minute = safeDate.getMinutes();

  return {
    date: dateStr,
    hour,
    minute,
    ampm,
  };
}

/**
 * Converts 12-hour components back into an ISO string
 */
export function twelveHourToIso(components: Parsed12HourTime): string {
  const [yearStr, monthStr, dayStr] = components.date.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10) - 1;
  const day = parseInt(dayStr, 10);

  let hours24 = components.hour % 12;
  if (components.ampm === "PM") {
    hours24 += 12;
  }

  const d = new Date(year, month, day, hours24, components.minute, 0, 0);
  return d.toISOString();
}

/**
 * Helper to get today's date formatted as YYYY-MM-DD in local time
 */
export function getLocalTodayString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
