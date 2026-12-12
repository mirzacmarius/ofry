import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@ofry/ui/components/dropdown-menu";
import { useNavigate } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import type { ReactNode } from "react";

import { authClient } from "@/lib/auth-client";
import { pushOffBeforeSignOut } from "@/lib/push";

/** The account menu itself, loaded on intent by UserMenu, which passes the trigger's look and the user. */
export default function UserMenuContent({
  defaultOpen,
  triggerClassName,
  name,
  email,
  children,
}: {
  defaultOpen: boolean;
  triggerClassName: string;
  name: string | undefined;
  email: string | undefined;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const convex = useConvex();

  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger aria-label="Contul meu" className={triggerClassName}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 bg-card">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <div className="font-medium text-foreground">{name}</div>
            <div className="text-xs font-normal">{email}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate({ to: "/account" })}>Contul meu</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({ to: "/my-ads" })}>Anunțurile mele</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({ to: "/favorites" })}>Favorite</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({ to: "/messages" })}>Mesaje</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({ to: "/notifications" })}>Notificări</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({ to: "/saved-searches" })}>Căutări salvate</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={async () => {
              // Before the session ends: this browser stops getting the account's notifications.
              await pushOffBeforeSignOut(convex);
              await authClient.signOut({
                fetchOptions: { onSuccess: () => navigate({ to: "/" }) },
              });
            }}
          >
            Ieși din cont
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
