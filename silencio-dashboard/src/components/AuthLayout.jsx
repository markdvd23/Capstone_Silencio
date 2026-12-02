import tipLogo from "../assets/tip-logo.jpg";
import { T } from "../theme/tokens";

// Shared frame for the sign-in and sign-up pages. Each page used to carry its
// own copy of the colours, ~120 lines of CSS and the brand panel, and the two
// had drifted (different wave opacities, a stray decimal in one photo's
// opacity). One layout, colours from theme/tokens.js, styles in index.css
// under "Auth pages".
//
// The brand panel deliberately has no live-looking numbers: it used to show
// "8 Quiet · 2 Moderate · 1 Alert" chips with animated bars, which were
// invented and, on a monitoring system, read as real data.

const FEATURES = [
  "A sensor on every study table — loudness only, no audio recorded",
  "Flags sustained conversation, not a cough or a dropped book",
  "Shows the librarian the exact table on a live floor map",
];

export default function AuthLayout({ photo, title, subtitle, children }) {
  return (
    <div className="auth-page">
      <section className="auth-panel auth-panel--brand">
        <div className="auth-brand">
          <img className="auth-brand__logo" src={tipLogo} alt="" />
          <div>
            <div className="auth-brand__name">Silencio</div>
            <div className="auth-brand__place">T.I.P. QC Library</div>
          </div>
        </div>

        <div className="auth-pitch">
          <h1 className="auth-pitch__headline">
            Find the table that’s talking <span style={{ color: T.yellow }}>in seconds.</span>
          </h1>
          <ul className="auth-pitch__list">
            {FEATURES.map((f) => (
              <li key={f}>
                <CheckIcon />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="auth-panel auth-panel--form">
        {photo && <div className="auth-photo" style={{ backgroundImage: `url(${photo})` }} />}
        <div className="auth-form-card">
          <h2 className="auth-form-card__title">{title}</h2>
          {subtitle && <p className="auth-form-card__subtitle">{subtitle}</p>}
          {children}
        </div>
      </section>
    </div>
  );
}

// Password input with a Show/Hide toggle that sits inside the right edge. The
// toggle is type="button" and only as wide as its word: an earlier version was
// stretched to 100% by a shared class, covered the input and ate every click.
export function PasswordField({ id, value, onChange, shown, onToggle, onKeyDown, autoComplete, placeholder = "••••••••••" }) {
  return (
    <div className="auth-field-wrap">
      <input id={id} className="input-field" type={shown ? "text" : "password"} value={value}
        onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
        autoComplete={autoComplete} placeholder={placeholder} />
      {onToggle && (
        <button type="button" className="auth-reveal" onClick={onToggle}
          aria-label={shown ? "Hide password" : "Show password"}>
          {shown ? "Hide" : "Show"}
        </button>
      )}
    </div>
  );
}

// One icon style for the whole layout: 16 px, 2 px stroke, round caps.
function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="auth-icon">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
