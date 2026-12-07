import React, { useState, useEffect } from "react";
import { KioskView } from "./components/kiosk/KioskView";
import { ManagerPortal } from "./components/manager/ManagerPortal";
import { logoutManager } from "./utils/managerAuth";

export default function App() {
  const [view, setView] = useState<"kiosk" | "manager">(() => {
    if (typeof window !== "undefined" && window.location.hash === "#manager") {
      return "manager";
    }
    return "kiosk";
  });

  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === "#manager") {
        setView("manager");
      } else {
        // Leaving manager portal via URL hash change or back button
        logoutManager();
        setView("kiosk");
      }
    };

    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const navigateToManager = () => {
    window.location.hash = "#manager";
    setView("manager");
  };

  const navigateToKiosk = () => {
    logoutManager();
    window.location.hash = "";
    setView("kiosk");
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 selection:bg-emerald-500 selection:text-white">
      {view === "kiosk" ? (
        <KioskView onOpenManagerPortal={navigateToManager} />
      ) : (
        <ManagerPortal onBackToKiosk={navigateToKiosk} />
      )}
    </div>
  );
}
