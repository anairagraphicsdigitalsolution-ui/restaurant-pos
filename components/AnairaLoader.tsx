export default function AnairaLoader({ label = "Preparing your workspace" }: { label?: string }) {
  return (
    <div className="anaira-loading" role="status" aria-live="polite" aria-label={label}>
      <div className="anaira-loading__content">
        <div className="anaira-loading__logo-wrap">
          <span className="anaira-loading__orbit anaira-loading__orbit--one" />
          <span className="anaira-loading__orbit anaira-loading__orbit--two" />
          <img className="anaira-loading__logo" src="/Logo.png" alt="Anaira" />
        </div>
        <div className="anaira-loading__brand">ANAIRA <span>POS</span></div>
        <div className="anaira-loading__label">{label}</div>
        <div className="anaira-loading__track"><span /></div>
      </div>
    </div>
  )
}
