import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ofry/ui/components/dropdown-menu";
import type { ReactNode } from "react";

import { useTheme } from "@/components/theme-provider";

/** The theme menu itself, loaded on intent by ModeToggle, which passes the trigger's look. */
export default function ModeMenu({
  defaultOpen,
  triggerClassName,
  children,
}: {
  defaultOpen: boolean;
  triggerClassName: string;
  children: ReactNode;
}) {
  const { setTheme } = useTheme();

  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger className={triggerClassName}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setTheme("light")}>Luminos</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("dark")}>Întunecat</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("system")}>Sistem</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
