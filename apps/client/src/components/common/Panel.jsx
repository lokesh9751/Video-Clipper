export function Panel({
  title,
  headerRight = null,
  className = '',
  children,
}) {
  return (
    <aside
      className={`bg-base border border-border-subtle rounded-xl flex flex-col min-h-0 overflow-hidden ${className}`}
    >
      {title && (
        <header className="h-10 px-3.5 shrink-0 border-b border-border-subtle flex items-center justify-between gap-2 bg-base">
          <span className="font-display text-[12px] font-semibold tracking-tight text-text-primary truncate">
            {title}
          </span>
          {headerRight}
        </header>
      )}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {children}
      </div>
    </aside>
  );
}