export function Panel({ title, headerRight, children, className = '' }) {
  return (
    <section className={`flex flex-col bg-base min-w-0 min-h-0 ${className}`}>
      {title && (
        <header className="h-8 shrink-0 flex items-center justify-between px-3 bg-elevated border-b border-border-subtle">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary select-none">
            {title}
          </h2>
          {headerRight && (
            <div className="flex items-center gap-1">{headerRight}</div>
          )}
        </header>
      )}
      <div className="flex-1 min-h-0 overflow-auto">{children}</div>
    </section>
  );
}