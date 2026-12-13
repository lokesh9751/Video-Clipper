export function Button({
  children,
  variant = 'secondary',
  size = 'compact',
  className = '',
  type = 'button',
  ...props
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-[4px] font-medium transition-colors duration-100 select-none disabled:opacity-40 disabled:cursor-not-allowed';

  const variants = {
    primary:
      'bg-accent text-text-primary hover:bg-accent-hover active:bg-accent-hover border border-transparent',
    secondary:
      'bg-interactive text-text-primary border border-border-default hover:bg-active hover:border-border-strong',
    ghost:
      'bg-transparent text-text-secondary hover:text-text-primary hover:bg-interactive border border-transparent',
    toggleActive:
      'bg-active text-text-primary border border-border-strong',
  };

  const sizes = {
    compact: 'h-7 px-2.5 text-[12px]',
    standard: 'h-8 px-3 text-[12px]',
    icon: 'h-7 w-7 p-0',
  };

  return (
    <button
      type={type}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}