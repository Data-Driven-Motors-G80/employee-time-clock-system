export interface Employee {
  id: string;
  name: string;
  active: boolean;
  allowRemote?: boolean;
  createdAt: string;
}

export interface TimeEntry {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeActive: boolean;
  clockIn: string;
  clockInLocation?: string | null;
  clockInLatLng?: { lat: number; lng: number } | null;
  lunchStart: string | null;
  lunchStartLocation?: string | null;
  lunchStartLatLng?: { lat: number; lng: number } | null;
  lunchEnd: string | null;
  lunchEndLocation?: string | null;
  lunchEndLatLng?: { lat: number; lng: number } | null;
  clockOut: string | null;
  clockOutLocation?: string | null;
  clockOutLatLng?: { lat: number; lng: number } | null;
  isRemote?: boolean;
  isManualEdit: boolean;
  notes: string | null;
  hours: number;
  isForgotten: boolean;
  isOpen: boolean;
  autoClockedOut?: boolean;
  autoClockedIn?: boolean;
  flaggedForRevision?: boolean;
  revisionResolved?: boolean;
}

export type ShiftState = "not_clocked_in" | "clocked_in" | "on_lunch" | "back_from_lunch";

export interface KioskLookupResponse {
  employee: {
    id: string;
    name: string;
    allowRemote?: boolean;
  };
  currentState: ShiftState;
  currentEntry: any | null;
  lastPunchAt?: string | null;
}

export interface ArchiveMonth {
  month: string; // YYYY-MM
  count: number;
  isCurrentMonth: boolean;
  hasBeenDownloaded: boolean;
}

export interface Parsed12HourTime {
  date: string; // YYYY-MM-DD
  hour: number; // 1 - 12
  minute: number; // 0 - 59
  ampm: "AM" | "PM";
}
