import crypto from "crypto";
import { hashEmployeePasscode } from "./auth.js";
import { createEmployee, createTimeEntry, EmployeeRecord, TimeEntryRecord } from "./db.js";

const KIOSK = "🏢 Warehouse Kiosk";
const HOME = { loc: "📍 123 Demo St, Los Angeles, CA", latLng: { lat: 34.0522, lng: -118.2437 } };

function at(daysAgo: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

/** Populate the in-memory store with synthetic employees and a month of shifts. */
export async function seedDemoData(): Promise<void> {
  const people: Array<[string, string, string, boolean]> = [
    ["emp-demo01", "Avery Johnson", "1111", false],
    ["emp-demo02", "Jordan Lee", "2222", true],
    ["emp-demo03", "Sam Rivera", "3333", false],
    ["emp-demo04", "Casey Nguyen", "4444", false],
  ];

  for (const [id, name, pin, allowRemote] of people) {
    const emp: EmployeeRecord = {
      id,
      name,
      passcode_hash: hashEmployeePasscode(pin),
      active: true,
      allow_remote: allowRemote,
      created_at: at(60, 9),
    };
    await createEmployee(emp);
  }

  const base = (employee_id: string, clock_in: string): TimeEntryRecord => ({
    id: `te-${crypto.randomUUID().slice(0, 8)}`,
    employee_id,
    clock_in,
    clock_in_location: KIOSK,
    lunch_start: null,
    lunch_end: null,
    clock_out: null,
    is_manual_edit: false,
    notes: null,
    created_at: clock_in,
  });

  // Regular weekday shifts for the past ~4 weeks.
  for (let daysAgo = 1; daysAgo <= 28; daysAgo++) {
    const weekday = new Date(Date.now() - daysAgo * 86400000).getDay();
    if (weekday === 0 || weekday === 6) continue;

    for (const [id, , , allowRemote] of people) {
      const startHour = id === "emp-demo03" ? 7 : 8;
      const shift = base(id, at(daysAgo, startHour, (daysAgo * 7) % 20));
      shift.lunch_start = at(daysAgo, 12, 0);
      shift.lunch_end = at(daysAgo, 12, 30 + (daysAgo % 3) * 5);
      shift.lunch_start_location = KIOSK;
      shift.lunch_end_location = KIOSK;
      shift.clock_out = at(daysAgo, startHour + 8 + (daysAgo % 2), 40);
      shift.clock_out_location = KIOSK;

      if (allowRemote && daysAgo % 4 === 0) {
        shift.clock_in_location = HOME.loc;
        shift.clock_in_lat_lng = HOME.latLng;
        shift.clock_out_location = HOME.loc;
        shift.clock_out_lat_lng = HOME.latLng;
        shift.notes = "Worked from home - inventory reconciliation";
      }
      await createTimeEntry(shift);
    }
  }

  // Edge cases worth seeing on a printout.
  const forgotten = base("emp-demo04", at(3, 8, 5));
  forgotten.clock_out = at(3, 23, 59);
  forgotten.clock_out_location = KIOSK;
  forgotten.auto_clocked_out = true;
  forgotten.flagged_for_revision = true;
  forgotten.revision_resolved = false;
  forgotten.notes = "Forgot to clock out";
  await createTimeEntry(forgotten);

  const edited = base("emp-demo01", at(10, 9, 0));
  edited.clock_out = at(10, 17, 30);
  edited.is_manual_edit = true;
  edited.notes = "Manager manual time entry";
  await createTimeEntry(edited);

  const open = base("emp-demo03", at(0, 7, 30));
  await createTimeEntry(open);
}
