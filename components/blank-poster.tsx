const RING_RADIUS = 17;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

export function BlankPoster(props: { label: string; score: string; filledShare: number }) {
  return (
    <div
      aria-hidden
      className="relative mx-auto aspect-2/3 w-44 overflow-hidden rounded-xl bg-linear-to-b from-zinc-800 to-zinc-950 outline-1 -outline-offset-1 outline-white/10"
    >
      <span className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap rounded-b-lg bg-black/40 px-3.5 pb-1.5 pt-1 text-xs font-semibold text-white">
        {props.label}
      </span>
      <svg className="absolute bottom-3 right-3.5 h-9 w-9" viewBox="0 0 36 36">
        <circle cx="18" cy="18" fill="rgb(0 0 0 / 0.55)" r="18" />
        <circle
          cx="18"
          cy="18"
          fill="none"
          r={RING_RADIUS}
          stroke="#e74c3c"
          strokeDasharray={`${RING_LENGTH * props.filledShare} ${RING_LENGTH}`}
          strokeLinecap="round"
          strokeWidth="2"
          transform="rotate(-90 18 18)"
        />
        <text fill="#fff" fontSize="12" fontWeight="700" textAnchor="middle" x="18" y="22.3">
          {props.score}
        </text>
      </svg>
    </div>
  );
}
