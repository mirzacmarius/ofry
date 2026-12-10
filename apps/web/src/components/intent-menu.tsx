import { type ReactNode, Suspense, useState } from "react";

type Stage = "idle" | "near" | "pressed";

/**
 * A menu button whose menu code loads on intent: hovering or focusing the button starts the
 * download, and a press made before the menu arrives opens it as soon as it does. Until then
 * the button is a plain one that looks the same, so the menu library stays out of the first view.
 */
export function IntentMenu({
  load,
  menu,
  className,
  label,
  children,
}: {
  /** Starts the download of the menu's module; `menu` renders the lazy component from it. */
  load: () => unknown;
  menu: (defaultOpen: boolean) => ReactNode;
  className: string;
  label?: string;
  children: ReactNode;
}) {
  const [stage, setStage] = useState<Stage>("idle");
  const button = (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={false}
      onPointerEnter={() => {
        load();
        setStage((s) => (s === "idle" ? "near" : s));
      }}
      onFocus={() => load()}
      onClick={() => {
        load();
        setStage("pressed");
      }}
    >
      {children}
    </button>
  );
  if (stage === "idle") return button;
  return <Suspense fallback={button}>{menu(stage === "pressed")}</Suspense>;
}
