import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpFromLine,
  Check,
  FileText,
  Laptop,
  MessageCircle,
  Smartphone,
} from "lucide-react";
export default function Home() {
  return (
    <main className="fs-home">
      <div className="fs-home-grid">
        <section>
          <p className="fs-eyebrow">PEER-TO-PEER FILE SHARING</p>
          <h1>Share at the speed of connection.</h1>
          <p className="fs-lede">
            Send files between devices, exchange messages, and keep everything
            within a single responsive workspace. No account needed.
          </p>
          <div className="fs-home-actions">
            <Link href="/transfer" className="fs-primary">
              <ArrowLeftRight size={19} /> Open workspace
            </Link>
            <a href="#how-it-works" className="fs-secondary">
              How it works
            </a>
          </div>
        </section>
        <section
          className="fs-home-preview"
          aria-label="FileShare workspace illustration"
        >
          <div className="fs-panel-title">
            <h2>Your devices</h2>
            <span className="fs-badge online">
              <span className="fs-dot" /> Connected
            </span>
          </div>
          <div className="fs-device-map online">
            <div className="fs-map-line">
              <span />
              <span />
              <span />
            </div>
            <div className="fs-device">
              <Smartphone />
            </div>
            <div className="fs-device fs-remote">
              <Laptop />
            </div>
          </div>
          <div className="fs-file-row">
            <span className="fs-file-icon fs-doc">
              <FileText size={21} />
            </span>
            <div className="fs-file-meta">
              <strong>Project notes.pdf</strong>
              <small>Example transfer</small>
              <div className="fs-progress complete">
                <span style={{ width: "100%" }} />
              </div>
            </div>
            <span className="fs-file-status complete">
              <Check size={16} />
              Received
            </span>
          </div>
          <div className="fs-file-row">
            <span className="fs-file-icon">
              <MessageCircle size={21} />
            </span>
            <div className="fs-file-meta">
              <strong>Peer chat</strong>
              <small>One workspace, two devices</small>
            </div>
          </div>
        </section>
      </div>
      <section className="fs-home-points" id="how-it-works">
        <article className="fs-home-point">
          <ArrowLeftRight />
          <div>
            <h2>Connect devices</h2>
            <p>
              Exchange a device ID or invite link and accept the connection
              request.
            </p>
          </div>
        </article>
        <article className="fs-home-point">
          <ArrowUpFromLine />
          <div>
            <h2>Share multiple files</h2>
            <p>
              Queue files and see real-time per-file progress and receiver
              confirmation.
            </p>
          </div>
        </article>
        <article className="fs-home-point">
          <MessageCircle />
          <div>
            <h2>Stay in touch</h2>
            <p>
              Chat with the connected device without leaving the transfer
              workspace.
            </p>
          </div>
        </article>
      </section>
    </main>
  );
}
