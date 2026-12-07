import { Router, Request, Response } from "express";
import crypto from "crypto";
import {
  getEmployeeByPasscode,
  getEmployeeById,
  getLatestTimeEntryForEmployee,
  getOpenTimeEntriesForEmployee,
  createTimeEntry,
  updateTimeEntry,
  processAutoClockOuts,
} from "../db.js";

import { rateLimit } from "../rateLimit.js";

const router = Router();

// Throttle passcode guessing: 4-6 digit PINs are small keyspaces.
const lookupLimiter = rateLimit({
  max: 20,
  windowMs: 60 * 1000,
  message: "Too many attempts. Please wait a minute and try again.",
});

// Lookup employee by passcode
router.post("/lookup", lookupLimiter, async (req: Request, res: Response) => {
  try {
    const { passcode } = req.body;
    if (!passcode || typeof passcode !== "string" || !/^\d{4,6}$/.test(passcode)) {
      return res.status(400).json({ error: "Passcode must be 4 to 6 numeric digits." });
    }

    // Proactively auto clock-out any shifts that passed 11:59 PM same day
    await processAutoClockOuts().catch((err) => console.error("Auto clock-out error:", err));

    const employee = await getEmployeeByPasscode(passcode);
    if (!employee) {
      return res.status(401).json({ error: "Invalid passcode. Please check your PIN and try again." });
    }

    if (!employee.active) {
      return res.status(403).json({ error: "Employee account is inactive. Please speak with your manager." });
    }

    // Get current shift state
    const latest = await getLatestTimeEntryForEmployee(employee.id);

    let currentState: "not_clocked_in" | "clocked_in" | "on_lunch" | "back_from_lunch" = "not_clocked_in";
    let currentEntry: any = null;

    if (latest && latest.clock_out === null) {
      currentEntry = latest;
      if (latest.lunch_start === null) {
        currentState = "clocked_in";
      } else if (latest.lunch_start !== null && latest.lunch_end === null) {
        currentState = "on_lunch";
      } else {
        currentState = "back_from_lunch";
      }
    }

    return res.json({
      employee: {
        id: employee.id,
        name: employee.name,
        allowRemote: Boolean(employee.allow_remote),
      },
      currentState,
      currentEntry,
      // Most recent punch of any kind, used by the kiosk to detect the first clock-in of a new day.
      lastPunchAt: latest ? (latest.clock_out || latest.clock_in || null) : null,
    });
  } catch (error: any) {
    console.error("Kiosk lookup error:", error);
    return res.status(500).json({ error: "Server error during lookup." });
  }
});

// Perform clock in/out/lunch actions
router.post("/action", async (req: Request, res: Response) => {
  try {
    const { employeeId, action, location, lat, lng, isRemote, auto } = req.body;
    if (!employeeId || !action) {
      return res.status(400).json({ error: "Employee ID and action are required." });
    }

    const validActions = ["clock_in", "start_lunch", "end_lunch", "clock_out"];
    if (!validActions.includes(action)) {
      return res.status(400).json({ error: "Invalid action." });
    }

    const employee = await getEmployeeById(employeeId);
    if (!employee) {
      return res.status(400).json({ error: "Employee account not found. Please re-enter your PIN." });
    }

    if (!employee.active) {
      return res.status(403).json({ error: "Employee account is inactive." });
    }

    if (isRemote && !employee.allow_remote) {
      return res.status(403).json({
        error: "Remote punching is not enabled for your account. Please clock in at the Warehouse Kiosk or speak with your manager.",
      });
    }

    const punchLocation = location || (isRemote ? "Remote Device" : "🏢 Warehouse Kiosk");
    const latLngObj = (lat !== undefined && lng !== undefined && lat !== null && lng !== null)
      ? { lat: Number(lat), lng: Number(lng) }
      : null;

    // Ensure any open shifts that reached 11:59 PM same day are closed
    await processAutoClockOuts().catch((err) => console.error("Auto clock-out error:", err));

    // Get open entry if any
    const openEntries = await getOpenTimeEntriesForEmployee(employeeId);
    const openEntry = openEntries.length > 0 ? openEntries[0] : null;
    const nowIso = new Date().toISOString();

    if (action === "clock_in") {
      if (openEntry) {
        return res.status(400).json({ error: "Already clocked in." });
      }

      const newId = crypto.randomUUID();
      await createTimeEntry({
        id: newId,
        employee_id: employeeId,
        clock_in: nowIso,
        clock_in_location: punchLocation,
        clock_in_lat_lng: latLngObj,
        lunch_start: null,
        lunch_end: null,
        clock_out: null,
        is_manual_edit: false,
        notes: null,
        created_at: nowIso,
        // Kiosk clocked them in after they entered a PIN but never tapped Clock In.
        auto_clocked_in: auto === true && !isRemote,
      });

      return res.json({
        success: true,
        message: `Welcome, ${employee.name}. Clocked in.`,
        action,
      });
    }

    if (action === "start_lunch") {
      if (!openEntry) {
        return res.status(400).json({ error: "You are not clocked in." });
      }
      if (openEntry.lunch_start !== null) {
        return res.status(400).json({ error: "Lunch has already been started." });
      }

      await updateTimeEntry(openEntry.id, {
        lunch_start: nowIso,
        lunch_start_location: punchLocation,
        lunch_start_lat_lng: latLngObj,
      });

      return res.json({
        success: true,
        message: `Enjoy your lunch, ${employee.name}.`,
        action,
      });
    }

    if (action === "end_lunch") {
      if (!openEntry) {
        return res.status(400).json({ error: "You are not clocked in." });
      }
      if (openEntry.lunch_start === null) {
        return res.status(400).json({ error: "Lunch has not been started." });
      }
      if (openEntry.lunch_end !== null) {
        return res.status(400).json({ error: "Lunch has already ended." });
      }

      await updateTimeEntry(openEntry.id, {
        lunch_end: nowIso,
        lunch_end_location: punchLocation,
        lunch_end_lat_lng: latLngObj,
      });

      return res.json({
        success: true,
        message: `Welcome back, ${employee.name}. Lunch ended.`,
        action,
      });
    }

    if (action === "clock_out") {
      if (!openEntry) {
        return res.status(400).json({ error: "You are not clocked in." });
      }
      if (openEntry.lunch_start !== null && openEntry.lunch_end === null) {
        return res.status(400).json({ error: "Cannot clock out while on lunch break. Please end your lunch first." });
      }

      await updateTimeEntry(openEntry.id, {
        clock_out: nowIso,
        clock_out_location: punchLocation,
        clock_out_lat_lng: latLngObj,
      });

      return res.json({
        success: true,
        message: `Thank you, ${employee.name}. Clocked out.`,
        action,
      });
    }

    return res.status(400).json({ error: "Unhandled action." });
  } catch (error: any) {
    console.error("Kiosk action error:", error);
    return res.status(500).json({ error: "Server error during action." });
  }
});

export default router;
