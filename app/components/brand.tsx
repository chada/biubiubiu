import { cn } from "@/lib/utils";

// Glyph paths from public/Icon.svg (the master artwork). If the artwork changes,
// update these and run `npm run brand` to regenerate the icon files.
const BUBBLE =
  "M346.380342,0 C401.951045,0 447,44.8597581 447,100.197074 C447,155.53439 401.951045,200.394148 346.380342,200.394148 L282.278517,200.394148 L214.099077,258.570277 C210.259526,261.846477 204.32906,259.129753 204.32906,254.094669 L204.327876,200.394148 L197.226496,200.394148 C182.340085,200.394148 170.244079,188.497182 170.003648,173.730348 L170,173.281999 L170,27.1121495 C170,12.1385228 182.189717,0 197.226496,0 Z";
const TRAILS = [
  "M133.304688,0 C143.077539,0 151,7.89316172 151,17.6298701 C151,27.2433291 143.276838,35.059618 133.674907,35.2559583 L133.304688,35.2597403 L86.1171875,35.2597403 C76.3443363,35.2597403 68.421875,27.3665785 68.421875,17.6298701 C68.421875,8.01641119 76.145037,0.200122272 85.7469684,0.00378191119 L86.1171875,0 Z",
  "M133.304688,72.8701299 C143.077539,72.8701299 151,80.7632916 151,90.5 C151,100.113459 143.276838,107.929748 133.674907,108.126088 L133.304688,108.12987 L17.6953125,108.12987 C7.92246126,108.12987 0,100.236708 0,90.5 C0,80.8865411 7.72316204,73.0702521 17.3250934,72.8739118 L17.6953125,72.8701299 Z",
  "M133.304688,145.74026 C143.077539,145.74026 151,153.633421 151,163.37013 C151,172.983589 143.276838,180.799878 133.674907,180.996218 L133.304688,181 L74.3203125,181 C64.5474613,181 56.625,173.106838 56.625,163.37013 C56.625,153.756671 64.348162,145.940382 73.9500934,145.744042 L74.3203125,145.74026 Z",
];

/** The bubble-and-trails glyph. Colours come from --brand-bubble and --brand-trail. */
export function BrandGlyph({
  animated = false,
  className,
  ...props
}: React.ComponentProps<"svg"> & { animated?: boolean }) {
  return (
    <svg
      viewBox="0 0 447 259"
      aria-hidden
      {...props}
      className={cn("biu-glyph", animated && "biu-animate", className)}
    >
      <path className="biu-bubble" d={BUBBLE} />
      <g transform="translate(0 10)">
        {TRAILS.map((d) => (
          <path key={d} className="biu-trail" d={d} />
        ))}
      </g>
    </svg>
  );
}

/** Inline loading indicator: the glyph firing its trails, plus a visible label. */
export function BiuLoader({ label, className }: { label: string; className?: string }) {
  return (
    <p role="status" className={cn("flex items-center gap-2 text-sm text-muted-foreground", className)}>
      <BrandGlyph animated className="h-4 w-auto shrink-0" />
      {label}
    </p>
  );
}

/**
 * Full-screen launch screen. In the installed app it continues the iOS launch
 * image (same colour, glyph size and position); in a browser tab it is a plain
 * loader on the page background.
 */
export function SplashScreen({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="biu-splash">
      <BrandGlyph animated />
    </div>
  );
}
