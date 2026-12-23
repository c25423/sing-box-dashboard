export type SelectWidth = "fit" | "full";
export type SelectOpenIntent = "keyboard" | "pointer";

export interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

export function isBaseUIHandlerPrevented(event: unknown): boolean {
  return (
    event !== null &&
    typeof event === "object" &&
    Boolean((event as { baseUIHandlerPrevented?: boolean }).baseUIHandlerPrevented)
  );
}

export function shouldShowHighlightOnOpen({
  reason,
  isKeyboardEvent = false,
  openIntent = null,
}: {
  reason?: string;
  isKeyboardEvent?: boolean;
  openIntent?: SelectOpenIntent | null;
}): boolean {
  return reason === "list-navigation" || openIntent === "keyboard" || isKeyboardEvent;
}

const SELECT_NAVIGATION_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const MENU_NAVIGATION_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);

interface NavigationKeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

function matchesNavigationKeys(
  { key, ctrlKey, metaKey, altKey }: NavigationKeyInput,
  keys: ReadonlySet<string>,
): boolean {
  if (ctrlKey || metaKey || altKey) {
    return false;
  }
  if (keys.has(key)) {
    return true;
  }
  return key.length === 1 && key !== " ";
}

export function isSelectNavigationKey(event: NavigationKeyInput): boolean {
  return matchesNavigationKeys(event, SELECT_NAVIGATION_KEYS);
}

export function isMenuNavigationKey(event: NavigationKeyInput): boolean {
  return matchesNavigationKeys(event, MENU_NAVIGATION_KEYS);
}

export function isStationaryOpenMouseMove(
  eventPos: PointerPosition,
  openPos: PointerPosition | null,
): boolean {
  if (openPos === null) {
    return false;
  }
  if (Math.abs(openPos.x) < 1 && Math.abs(openPos.y) < 1) {
    return false;
  }
  return Math.abs(eventPos.x - openPos.x) < 1 && Math.abs(eventPos.y - openPos.y) < 1;
}
