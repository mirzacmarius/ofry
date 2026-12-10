import { api } from "@ofry/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { lazy } from "react";

import { IntentMenu } from "./intent-menu";

const loadMenu = () => import("./user-menu-content");
const UserMenuContent = lazy(loadMenu);

const TRIGGER_CLASS =
  "flex size-10 items-center justify-center rounded-full bg-surface text-sm font-bold text-foreground outline-none transition hover:bg-surface-strong focus-visible:ring-3 focus-visible:ring-ring";

export default function UserMenu() {
  const user = useQuery(api.auth.getCurrentUser);
  const initial = (user?.name || user?.email || "?").charAt(0).toUpperCase();

  return (
    <IntentMenu
      load={loadMenu}
      menu={(open) => (
        <UserMenuContent defaultOpen={open} triggerClassName={TRIGGER_CLASS} name={user?.name} email={user?.email}>
          {initial}
        </UserMenuContent>
      )}
      className={TRIGGER_CLASS}
      label="Contul meu"
    >
      {initial}
    </IntentMenu>
  );
}
