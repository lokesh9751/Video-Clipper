const VARIANT_CLASSES = {
  primary:
    'bg-white text-[#09090b] hover:bg-[#e4e4e7] active:bg-[#d4d4d8] font-semibold border border-white/10 shadow-xs',
  secondary:
    'bg-[#1a1a20] text-[#fafafa] hover:bg-[#23232b] active:bg-[#2b2b35] border border-white/10 hover:border-white/16 font-medium',
  ghost:
    'bg-transparent text-[#a1a1aa] hover:text-[#fafafa] hover:bg-white/[0.06] active:bg-white/[0.1] border border-transparent font-medium',
  toggleActive:
    'bg-white/[0.12] text-[#fafafa] border border-white/25 hover:bg-white/[0.16] font-medium',
  danger:
    'bg-red-500/10 text-red-400 hover:bg-red-500/20 hover:text-red-300 border border-red-500/25 font-medium',
};

const SIZE_CLASSES = {
  compact: 'h-7.5 px-2.5 text-[12px] rounded-lg gap-1.5',
  standard: 'h-9 px-4 text-[13px] rounded-xl gap-2',
  lg: 'h-11 px-5 text-[13px] rounded-xl gap-2',
  icon: 'h-7.5 w-7.5 p-0 rounded-lg justify-center',
};

export function Button({
  variant = 'secondary',
  size = 'standard',
  type = 'button',
  className = '',
  children,
  ...props
}) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center whitespace-nowrap select-none cursor-pointer transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:opacity-40 disabled:pointer-events-none ${
        VARIANT_CLASSES[variant] || VARIANT_CLASSES.secondary
      } ${SIZE_CLASSES[size] || SIZE_CLASSES.standard} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}