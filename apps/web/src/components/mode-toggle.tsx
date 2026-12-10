import { Moon, Sun } from "lucide-react";
import { lazy } from "react";

import { IntentMenu } from "./intent-menu";

const loadMenu = () => import("./mode-menu");
const ModeMenu = lazy(loadMenu);

const TRIGGER_CLASS = "btn btn-ghost btn-icon relative";

const icon = (
  <>
    <Sun className="h-[1.2rem] w-[1.2rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
    <Moon className="absolute h-[1.2rem] w-[1.2rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
    <span className="sr-only">Schimbă tema</span>
  </>
);

export function ModeToggle() {
  return (
    <IntentMenu
      load={loadMenu}
      menu={(open) => (
        <ModeMenu defaultOpen={open} triggerClassName={TRIGGER_CLASS}>
          {icon}
        </ModeMenu>
      )}
      className={TRIGGER_CLASS}
    >
      {icon}
    </IntentMenu>
  );
}
