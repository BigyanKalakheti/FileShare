"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Download, X } from "lucide-react";
import ThemeBtn from "./ThemeBtn";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export default function Navbar() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(display-mode: standalone)");
    setStandalone(media.matches || Boolean((navigator as any).standalone));
    const capture = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    const installed = () => {
      setStandalone(true);
      setPrompt(null);
      setHelp(false);
    };
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  async function install() {
    if (prompt) {
      try {
        await prompt.prompt();
        const result = await prompt.userChoice;
        if (result.outcome === "accepted") setStandalone(true);
      } finally {
        setPrompt(null);
      }
    } else setHelp(!help);
  }
  return (
    <>
      <header className="fs-nav">
        <div className="fs-nav-inner">
          <Link className="fs-brand" href="/">
            <span className="fs-brand-mark">
              <ArrowLeftRight aria-hidden="true" size={25} />
            </span>
            <div>
              <strong>FileShare</strong>
              <small>PEER TO PEER</small>
            </div>
          </Link>
          <div className="fs-navigation">
            <Link className="fs-nav-link" href="/transfer">
              Workspace
            </Link>
            {!standalone && (
              <button className="fs-secondary" onClick={install}>
                <Download size={16} /> Install app
              </button>
            )}
            <ThemeBtn />
          </div>
        </div>
      </header>
      {help && (
        <div className="fs-install-note" role="status">
          <span>
            <strong>Install FileShare:</strong> use Install app / Add to Home
            Screen in your browser menu. On iPhone, open Share and choose Add to
            Home Screen.
          </span>
          <button
            className="fs-icon-button"
            aria-label="Close install help"
            onClick={() => setHelp(false)}
          >
            <X size={18} />
          </button>
        </div>
      )}
    </>
  );
}
