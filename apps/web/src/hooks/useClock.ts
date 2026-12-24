import { useEffect, useState } from "react";

// Shared by Taskbar (desktop) and MobileStatusBar (mobile): both show a
// clock in their tray. Minute resolution is all either display has, so this
// only needs to be roughly minute-accurate — a 15s tick keeps it within a
// quarter minute without waking the tab every second.
export function useClock(): { time: string; date: string } {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  return {
    time: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    date: now.toLocaleDateString([], { day: "2-digit", month: "short" }),
  };
}
