import { createContext, useContext, type ReactNode, type RefObject } from "react";

export const OPEN_MODAL_SELECTOR =
  '[role="dialog"][data-open], [role="alertdialog"][data-open]';

export function hasOpenModalDialog(): boolean {
  return document.querySelector(OPEN_MODAL_SELECTOR) !== null;
}

export interface SidebarContextValue {
  isOverlay: boolean;
  overlayOpen: boolean;
  dockedHeader: boolean;
  headerSlot: HTMLDivElement | null;
  toggleOverlay: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  navBadgeDot?: ReactNode;
}

const DEFAULT_TRIGGER_REF: RefObject<HTMLButtonElement | null> = { current: null };

const DEFAULT_SIDEBAR_CONTEXT: SidebarContextValue = {
  isOverlay: false,
  overlayOpen: false,
  dockedHeader: false,
  headerSlot: null,
  toggleOverlay: () => {},
  triggerRef: DEFAULT_TRIGGER_REF,
  navBadgeDot: undefined,
};

const SidebarContext = createContext<SidebarContextValue>(DEFAULT_SIDEBAR_CONTEXT);

export interface SidebarProviderProps {
  value: SidebarContextValue;
  children: ReactNode;
}

export function SidebarProvider({ value, children }: SidebarProviderProps) {
  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function useSidebar(): SidebarContextValue {
  return useContext(SidebarContext);
}
