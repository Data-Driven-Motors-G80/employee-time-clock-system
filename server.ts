import express from "express";
import cookieParser from "cookie-parser";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { initDb, migratePlaintextPasscodes, processAutoClockOuts } from "./server/db.js";
import kioskRouter from "./server/routes/kiosk.js";
import managerRouter from "./server/routes/manager.js";

dotenv.config();

// Ensure business timezone is configured (default Pacific Time)
if (!process.env.TZ) {
  process.env.TZ = process.env.APP_TIMEZONE || "America/Los_Angeles";
}

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();

  // Trust the first proxy hop (Render, etc.) so req.ip reflects the real client
  app.set("trust proxy", 1);

  // Basic middlewares
  app.use(express.json());
  app.use(cookieParser());

  // Health check - always responds immediately
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "time-clock", timestamp: new Date().toISOString() });
  });

  // API Routes
  app.use("/api/kiosk", kioskRouter);
  app.use("/api/manager", managerRouter);

  // Fallback handler for any unmatched /api requests (returns 503 so clients automatically retry)
  app.all("/api*", (_req, res) => {
    res.status(503).json({ error: "The time clock system is connecting. Please wait a moment." });
  });

  // Global error handler for API routes to guarantee valid JSON responses
  app.use("/api", (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("API Unhandled Error:", err);
    res.status(err.status || 500).json({ error: "The time clock service is momentarily busy. Please try again." });
  });

  // Vite development middleware or static production serving
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Bind and listen immediately so the host's health checks pass quickly
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Time Clock server running at http://0.0.0.0:${PORT}`);
  });

  // Initialize Firebase Firestore cloud database asynchronously in the background
  initDb()
    .then(async () => {
      await migratePlaintextPasscodes().catch((err) => console.error("Passcode migration error:", err));

      // Run initial check for forgotten shifts to auto clock-out at 11:59 PM
      await processAutoClockOuts().catch((err) => console.error("Initial auto clock-out check error:", err));

      // Periodic worker: check for shifts crossing 11:59 PM every 60 seconds
      setInterval(() => {
        processAutoClockOuts().catch((err) => console.error("Periodic auto clock-out check error:", err));
      }, 60 * 1000);
    })
    .catch((err) => {
      console.error("Failed to initialize database:", err);
    });
}

startServer().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
