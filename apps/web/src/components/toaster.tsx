import { Toaster as Sonner } from "@ofry/ui/components/sonner";
import { useEffect } from "react";

import { toasterSlot } from "@/lib/toast";

/** The toast area, loaded with the first toast. Its effect runs after sonner's own, so toasts sent then are seen. */
export default function Toaster() {
  useEffect(() => toasterSlot.mounted(), []);
  return <Sonner richColors position="top-center" />;
}
